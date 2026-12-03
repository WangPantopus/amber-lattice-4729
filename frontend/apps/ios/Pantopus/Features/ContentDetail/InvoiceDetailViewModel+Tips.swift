//
//  InvoiceDetailViewModel+Tips.swift
//  Pantopus
//
//  Wave A — paying an invoice that takes a tip. The server quotes 18% /
//  20% / 25% / no tip (each with its total) and prices a custom tip
//  (`POST …/quote`); none is picked until the payer picks one, and Pay
//  stays off until then. Pay sends the chosen `tip_cents` with the
//  `expected_total_cents` the payer saw; a 409 `QUOTE_CHANGED` carries a
//  fresh quote, which is shown so the payer can choose again. Then the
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
    /// Clear a result toast once the view has shown it.
    func clearPaymentStatus() {
        paymentStatus = .idle
    }

    /// What the shipped PaymentSheet answered: confirm a paid one with the
    /// server and re-read the invoice; otherwise say what happened.
    internal func finishCheckout(_ outcome: CheckoutOutcome) async {
        switch outcome {
        case .paid:
            // The charge succeeded — tell the server so the invoice flips to
            // `paid`. A failure here is not a payment failure (the Stripe
            // webhook also reconciles), so we still report success and let the
            // re-read decide what the screen shows.
            _ = try? await api.request(
                BusinessInvoicesEndpoints.confirmInvoicePayment(id: invoiceId),
                as: BusinessInvoiceResponse.self
            )
            paymentStatus = .paid
            await fetch(showLoading: false)
        case .canceled:
            paymentStatus = .canceled
        case let .declined(message), let .failed(message):
            paymentStatus = .declined(message: message)
        }
    }

    internal func openTipSheet() {
        tipSelection = nil
        customQuote = nil
        customTipText = ""
        tipMessage = nil
        isTipSheetPresented = true
    }

    func selectTip(_ selection: InvoiceTipSelection) {
        tipSelection = selection
        tipMessage = nil
    }

    /// Prices the typed custom tip on the server; picks it when it's allowed.
    func quoteCustomTip() async {
        guard !isQuotingCustomTip else { return }
        guard let cents = BusinessMoneyFormat.cents(fromDollars: customTipText) else {
            tipMessage = "Enter a tip as an amount, like 5.00."
            return
        }
        isQuotingCustomTip = true
        defer { isQuotingCustomTip = false }
        do {
            let response: InvoicePayQuoteResponse = try await api.request(
                BusinessInvoicesEndpoints.quoteInvoice(id: invoiceId, tipCents: cents)
            )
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
            if let fresh = Self.changedQuote(in: error) {
                // The total moved: show the server's new quote and ask again.
                quote = fresh
                customQuote = nil
                tipSelection = nil
                state = .loaded(Self.project(invoice, quote: fresh))
                tipMessage = MoneyErrorBody.message(for: error, fallback: "The total changed. Check it and pay again.")
                return
            }
            tipMessage = MoneyErrorBody.message(for: error, fallback: "Couldn't start this payment. Please try again.")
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

    /// The fresh quote a 409 `QUOTE_CHANGED` carries.
    internal static func changedQuote(in error: any Error) -> InvoicePayQuoteDTO? {
        guard case let .clientError(status, body) = error as? APIError, status == 409,
              let data = body?.data(using: .utf8),
              let decoded = try? JSONDecoder().decode(InvoiceQuoteChangedBody.self, from: data),
              decoded.code == "QUOTE_CHANGED" else { return nil }
        return decoded.quote
    }
}

/// A tip the payer chose, with the server's total for it.
public struct InvoiceChosenTip: Sendable, Hashable {
    public let tipCents: Int
    public let totalCents: Int
    public let totalText: String
}
