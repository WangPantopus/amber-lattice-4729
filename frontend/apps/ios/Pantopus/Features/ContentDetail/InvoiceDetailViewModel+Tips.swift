//
//  InvoiceDetailViewModel+Tips.swift
//  Pantopus
//
//  Wave A — paying an invoice that takes a tip. The server quotes 18% /
//  20% / 25% / no tip (each with its total) and prices a custom tip
//  (`POST …/quote`); none is picked until the payer picks one, and Pay
//  stays off until then. Pay sends the chosen `tip_cents` with the
//  `expected_total_cents` the payer saw; on a 409 `QUOTE_CHANGED` the
//  invoice's own quote is read again and the payer chooses again. Then the
//  shipped Stripe PaymentSheet, exactly as without a tip.
//

import Foundation

/// The payer's tip choice in the tip sheet.
public enum InvoiceTipSelection: Hashable, Sendable {
    /// One of the server's `tip_choices`, by key.
    case preset(key: String)
    case custom
    case noTip
}

public extension InvoiceDetailViewModel {
    /// Short summary handed to the paid dock's Share action (system share
    /// sheet). Mirrors the Android string exactly, and quotes the server's
    /// own total so the shared text can never disagree with the screen.
    var shareSummary: String {
        let reference = Self.reference(for: invoiceId)
        guard let invoice else { return "Invoice \(reference) via Pantopus" }
        let total = Self.money(invoice.totalCents)
        if invoice.refundNote != nil, invoice.refundedCents == 0 {
            return "Invoice \(reference) · Paid \(total) via Pantopus. The refund came back."
        }
        if invoice.refundNote == nil, invoice.isRefunded { return "Invoice \(reference) · \(total) refunded in full via Pantopus" }
        if invoice.refund != nil {
            return "Invoice \(reference) · Paid \(total), \(Self.money(invoice.refundedCents)) refunded via Pantopus"
        }
        return invoice.status == "paid"
            ? "Invoice \(reference) · Paid \(total) via Pantopus"
            : "Invoice \(reference) · \(total) due via Pantopus"
    }

    /// Clear a result toast once the view has shown it.
    func clearPaymentStatus() {
        paymentStatus = .idle
    }

    /// What the shipped PaymentSheet answered: confirm a paid one with the
    /// server and re-read the invoice; otherwise say what happened.
    internal func finishCheckout(_ outcome: CheckoutOutcome) async {
        switch outcome {
        case .paid:
            // The card was accepted — tell the server so the invoice flips to
            // `paid`. The server may refuse at this moment (a total for money
            // between people would be passed, the request was cancelled):
            // nothing was taken then, and its sentence says so. Any other
            // failure leaves the answer open (the Stripe webhook also
            // reconciles): it reads as paid only if the re-read says `paid`.
            var isUnheard = false
            do {
                _ = try await api.request(
                    BusinessInvoicesEndpoints.confirmInvoicePayment(id: invoiceId),
                    as: BusinessInvoiceResponse.self
                )
                paymentStatus = .paid
            } catch {
                if case let .refused(message) = MoneyErrorBody.confirmAnswer(for: error) {
                    paymentStatus = .declined(message: message)
                } else {
                    isUnheard = true
                }
            }
            await fetch(showLoading: false)
            if isUnheard { paymentStatus = invoice?.status == "paid" ? .paid : .unconfirmed }
            // "To pay" and the chat's card for it follow at once.
            if api === APIClient.shared { ToPayCountStore.shared.moneyChanged() }
        case .canceled:
            paymentStatus = .canceled
        case let .declined(message), let .failed(message):
            paymentStatus = .declined(message: message)
        }
    }

    internal func openTipSheet() {
        tipSelection = nil
        customQuote = nil
        showsCustomTipField = false
        customTipText = ""
        tipMessage = nil
        isTipSheetPresented = true
    }

    func selectTip(_ selection: InvoiceTipSelection) {
        tipMessage = nil
        if selection == .custom {
            showsCustomTipField = true
            // Custom counts as picked only once the server has priced the amount.
            tipSelection = customQuote == nil ? nil : .custom
        } else {
            showsCustomTipField = false
            tipSelection = selection
        }
    }

    /// The custom amount changed after Apply: its price no longer holds, so
    /// neither does the Custom pick, until Apply prices it again.
    internal func customTipEdited() {
        guard customQuote != nil || tipSelection == .custom else { return }
        customQuote = nil
        if tipSelection == .custom { tipSelection = nil }
    }

    /// Prices the typed custom tip on the server; picks it when it's allowed.
    func quoteCustomTip() async {
        guard !isQuotingCustomTip else { return }
        let asked = customTipText
        guard let cents = BusinessMoneyFormat.cents(fromDollars: asked) else {
            tipMessage = "Enter a tip as an amount, like 5.00."
            return
        }
        isQuotingCustomTip = true
        defer { isQuotingCustomTip = false }
        do {
            let response: InvoicePayQuoteResponse = try await api.request(
                BusinessInvoicesEndpoints.quoteInvoice(id: invoiceId, tipCents: cents)
            )
            // Typed over while it was being priced: that price is for other words.
            guard customTipText == asked else { return }
            customQuote = response.pay
            tipSelection = .custom
            tipMessage = nil
        } catch {
            customQuote = nil
            if tipSelection == .custom { tipSelection = nil }
            tipMessage = MoneyErrorBody.message(for: error, fallback: "Couldn't price that tip. Try another amount.")
        }
    }

    /// The chosen tip and the total the server quoted for it; nil until the
    /// payer picks one (and, for a custom tip, until the server priced it).
    var chosenTip: InvoiceChosenTip? {
        switch tipSelection {
        case let .preset(key):
            quote?.tipChoices.first { $0.key == key }
                .map { InvoiceChosenTip(tipCents: $0.tipCents, totalCents: $0.totalCents, totalText: $0.totalText) }
        case .noTip:
            quote?.noTip.map { InvoiceChosenTip(tipCents: $0.tipCents, totalCents: $0.totalCents, totalText: $0.totalText) }
        case .custom:
            customQuote.map { InvoiceChosenTip(tipCents: $0.tipCents, totalCents: $0.totalCents, totalText: $0.totalText) }
        case nil:
            nil
        }
    }

    /// Pay with the chosen tip: `POST …/pay { tip_cents, expected_total_cents }`,
    /// then the shipped PaymentSheet.
    func payWithTip() async {
        guard let chosen = chosenTip, !isPayingWithTip, let invoice, Self.isPayable(invoice.status) else { return }
        isPayingWithTip = true
        defer { isPayingWithTip = false }
        tipMessage = nil
        paymentStatus = .paying
        let payment: PayInvoiceResponse
        do {
            payment = try await api.request(BusinessInvoicesEndpoints.payInvoice(
                id: invoiceId,
                body: PayInvoiceRequest(tipCents: chosen.tipCents, expectedTotalCents: chosen.totalCents)
            ))
        } catch {
            paymentStatus = .idle
            let message = MoneyErrorBody.message(for: error, fallback: "Couldn't start this payment. Please try again.")
            if MoneyErrorBody.from(error)?.code == "QUOTE_CHANGED" {
                // The total moved: read the invoice's own quote again (it has no tip in it), clear every pick, and
                // keep the server's sentence so the payer chooses again.
                customQuote = nil
                tipSelection = nil
                showsCustomTipField = false
                await fetch(showLoading: false)
                tipMessage = message
                return
            }
            tipMessage = message
            if case let .clientError(status, _) = error as? APIError, status == 400 || status == 409 {
                await fetch(showLoading: false)
            }
            return
        }
        let outcome = await checkout.present(payment.sheetParams)
        switch outcome {
        case .paid:
            isTipSheetPresented = false
        case let .declined(message), let .failed(message):
            tipMessage = message
        case .canceled:
            break
        }
        await finishCheckout(outcome)
    }
}

/// A tip the payer chose, with the server's total for it.
public struct InvoiceChosenTip: Sendable, Hashable {
    public let tipCents: Int
    public let totalCents: Int
    public let totalText: String
}
