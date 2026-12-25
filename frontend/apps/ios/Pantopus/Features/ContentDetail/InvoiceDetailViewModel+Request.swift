//
//  InvoiceDetailViewModel+Request.swift
//  Pantopus
//
//  The money loop on the payer's invoice screen (December 3, 2026): "No fee is
//  added. You pay $160.00." under the total, and a person's request read as a
//  request (from a person, Decline beside Pay, cancelled or declined when
//  closed). `POST /api/money/requests/:id/decline`; the server checks again.
//  A payer who never said they are 18 or older is asked where Pay refuses it
//  (403 `ADULT_CONFIRM_NEEDED`), and says so with `POST /api/money/adult-confirm`.
//

import Foundation

/// Pay was refused until the payer says they are 18 or older; `message` is the server's sentence.
struct InvoiceAdultConfirmNeeded: Error {
    let message: String
}

extension InvoiceDetailViewModel {
    /// `POST /api/businesses/invoices/:id/pay`. The client's 403 error keeps the
    /// refusal's sentence and drops its code, so the answer is read here: a 403
    /// that asks for "I'm 18 or older" is thrown as that, any other as before.
    func startPayment(_ body: PayInvoiceRequest) async throws -> PayInvoiceResponse {
        let reply = try await api.requestDataResponse(
            BusinessInvoicesEndpoints.payInvoice(id: invoiceId, body: body),
            includingForbidden: true
        )
        guard reply.response.statusCode == 403 else {
            do {
                return try JSONDecoder().decode(PayInvoiceResponse.self, from: reply.data)
            } catch {
                throw APIError.decoding(underlying: error)
            }
        }
        let sentence = APIError.readableForbiddenMessage(reply.data)
        if (try? JSONDecoder().decode(MoneyErrorBody.self, from: reply.data))?.code == "ADULT_CONFIRM_NEEDED" {
            throw InvoiceAdultConfirmNeeded(message: sentence ?? "Confirm you're 18 or older to send or pay money.")
        }
        throw APIError.forbidden(message: sentence)
    }

    /// "I'm 18 or older": says so to the server (as the chat's money sheet does), then starts the payment again.
    func confirmAdult() async {
        guard adultAsk != nil, !isConfirmingAdult else { return }
        isConfirmingAdult = true
        do {
            _ = try await api.request(MoneyEndpoints.adultConfirm(), as: JSONValue.self)
        } catch {
            isConfirmingAdult = false
            paymentStatus = .declined(message: MoneyErrorBody.message(for: error, fallback: "Couldn't confirm your age. Try again."))
            return
        }
        isConfirmingAdult = false
        adultAsk = nil
        await payNow()
    }

    /// The payer's words before paying: nothing is added to what they owe.
    static func noFeeModule(_ quote: InvoicePayQuoteDTO?) -> ContentDetailModule? {
        guard let noFee = quote?.noFeeText?.trimmingCharacters(in: .whitespacesAndNewlines), !noFee.isEmpty else { return nil }
        return .callout(ContentDetailCallout(
            identifier: "invoice-no-fee",
            style: .banner,
            tone: .neutral,
            icon: .shieldCheck,
            iconTone: .primary,
            title: noFee
        ))
    }

    /// Paid, and how much of it was refunded since, if some was.
    static func paidModule(_ invoice: BusinessInvoiceDTO) -> ContentDetailModule {
        let line = [refundedPart(invoice), paidSubtitle(invoice)].compactMap(\.self).joined(separator: " · ")
        let lines = [line.isEmpty ? nil : line, invoice.refundNote].compactMap(\.self)
        let isWithThem = invoice.refundNote == nil
        return .callout(ContentDetailCallout(
            identifier: "invoice-paid",
            style: .banner,
            tone: isWithThem ? .success : .neutral,
            icon: isWithThem ? .checkCircle : .undo2,
            iconTone: isWithThem ? .successOutline : .primary,
            title: invoice.refundLabel ?? (invoice.isPersonRequest ? "Paid" : "Invoice paid"),
            subtitle: lines.isEmpty ? nil : lines.joined(separator: "\n"),
            subtitleMono: false
        ))
    }

    /// "$20.00 of $60.00 was refunded": what reached them. Nil when nothing did.
    private static func refundedPart(_ invoice: BusinessInvoiceDTO) -> String? {
        guard invoice.refund != nil, invoice.refundedCents > 0 else { return nil }
        return "\(money(invoice.refundedCents)) of \(money(invoice.totalCents)) was refunded"
    }

    /// Paid, then refunded in full: what went back, and when it was paid. Once a bank sent it back, only what reached them is
    /// called refunded.
    static func refundedModule(_ invoice: BusinessInvoiceDTO) -> ContentDetailModule {
        let lines = [invoice.refundNote, paidSubtitle(invoice)].compactMap(\.self)
        return .callout(ContentDetailCallout(
            identifier: "invoice-refunded",
            style: .banner,
            tone: .neutral,
            icon: .undo2,
            iconTone: .primary,
            title: invoice.refundNote == nil
                ? "\(money(invoice.totalCents)) was refunded in full"
                : refundedPart(invoice) ?? invoice.refundLabel ?? RefundNote.cameBack,
            subtitle: lines.isEmpty ? nil : lines.joined(separator: "\n"),
            subtitleMono: false
        ))
    }

    /// A closed invoice says it was voided; a person's request, that it was cancelled or declined.
    static func voidTitle(_ invoice: BusinessInvoiceDTO) -> String {
        guard invoice.isPersonRequest else { return "This invoice has been voided" }
        switch invoice.state {
        case "declined": return "You declined this request"
        default: return "This request was cancelled"
        }
    }

    /// The payer can decline a person's request while it is unpaid (the server checks again).
    var offersDecline: Bool {
        guard let invoice else { return false }
        return invoice.isPersonRequest && Self.isPayable(invoice.status) && invoice.state != "declined"
            && invoice.state != "cancelled"
    }

    /// `POST /api/money/requests/:id/decline`, then the request is read again.
    func decline() async -> String? {
        adultAsk = nil
        do {
            _ = try await api.request(MoneyEndpoints.decline(invoiceId: invoiceId), as: MoneyCardResponse.self)
            if api === APIClient.shared { ToPayCountStore.shared.moneyChanged() }
            await fetch(showLoading: false)
            return nil
        } catch {
            await fetch(showLoading: false)
            return MoneyErrorBody.message(for: error, fallback: "Couldn't decline this request. Try again.")
        }
    }

    /// The dock: Pay (with Decline beside it for a person's request), or what closed it.
    static func dock(
        _ invoice: BusinessInvoiceDTO,
        total: String,
        isPaid: Bool,
        isVoid: Bool,
        asksForTip: Bool = false
    ) -> ContentDetailDock {
        // Their bank sent the refund back: the page says how it stands, and there is nothing to press but Share.
        if invoice.refundNote != nil, isPaid || invoice.isRefunded {
            return ContentDetailDock(only: ContentDetailDockButton(label: "Share", icon: .share))
        }
        if isPaid {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Share", icon: .share),
                primary: invoice.refund == nil
                    ? ContentDetailDockButton(label: "Paid in full", icon: .checkCircle, enabled: false)
                    : ContentDetailDockButton(label: invoice.refund?.label ?? "Refunded", icon: .undo2, enabled: false)
            )
        }
        if invoice.isRefunded {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Share", icon: .share),
                primary: ContentDetailDockButton(label: invoice.refund?.label ?? "Refunded", icon: .undo2, enabled: false)
            )
        }
        if isVoid {
            let label = invoice.isPersonRequest ? (invoice.state == "declined" ? "Declined" : "Cancelled") : "Invoice voided"
            return ContentDetailDock(
                primary: ContentDetailDockButton(label: label, icon: .xCircle, enabled: false)
            )
        }
        if isPayable(invoice.status) {
            // A person's request can be declined beside Pay.
            return ContentDetailDock(
                secondary: invoice.isPersonRequest ? ContentDetailDockButton(label: "Decline", icon: .x) : nil,
                primary: ContentDetailDockButton(label: asksForTip ? "Add a tip and pay" : "Pay \(total)", icon: .creditCard)
            )
        }
        return ContentDetailDock(
            primary: ContentDetailDockButton(label: "Not payable yet", icon: .clock, enabled: false)
        )
    }
}
