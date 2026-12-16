//
//  InvoiceDetailViewModel+Request.swift
//  Pantopus
//
//  The money loop on the payer's invoice screen (December 3, 2026): "No fee is
//  added. You pay $160.00." under the total, and a person's request read as a
//  request (from a person, Decline beside Pay, cancelled or declined when
//  closed). `POST /api/money/requests/:id/decline`; the server checks again.
//

import Foundation

extension InvoiceDetailViewModel {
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
        let refunded = invoice.refund == nil ? nil : "\(money(invoice.refundedCents)) of \(money(invoice.totalCents)) was refunded"
        let lines = [refunded, paidSubtitle(invoice)].compactMap(\.self)
        return .callout(ContentDetailCallout(
            identifier: "invoice-paid",
            style: .banner,
            tone: .success,
            icon: .checkCircle,
            iconTone: .successOutline,
            title: invoice.refund?.label ?? (invoice.isPersonRequest ? "Paid" : "Invoice paid"),
            subtitle: lines.isEmpty ? nil : lines.joined(separator: " · "),
            subtitleMono: false
        ))
    }

    /// Paid, then refunded in full: what went back, and when it was paid.
    static func refundedModule(_ invoice: BusinessInvoiceDTO) -> ContentDetailModule {
        .callout(ContentDetailCallout(
            identifier: "invoice-refunded",
            style: .banner,
            tone: .neutral,
            icon: .undo2,
            iconTone: .primary,
            title: "\(money(invoice.totalCents)) was refunded in full",
            subtitle: paidSubtitle(invoice),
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
        if isPaid {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Share", icon: .share),
                primary: invoice.refund == nil
                    ? ContentDetailDockButton(label: "Paid in full", icon: .checkCircle, enabled: false)
                    : ContentDetailDockButton(label: "Partly refunded", icon: .undo2, enabled: false)
            )
        }
        if invoice.isRefunded {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Share", icon: .share),
                primary: ContentDetailDockButton(label: "Refunded", icon: .undo2, enabled: false)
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
