//
//  InvoiceRefund.swift
//  Pantopus
//
//  What was refunded of an invoice, read the same way on the payer's invoice,
//  the business's lists and the bill in Mail. The server keeps an invoice
//  refunded in full `void`, with when it was paid, and one refunded in part
//  `paid`, with `refunded_cents`. An invoice called off before it was paid is
//  `void` and no more.
//

import Foundation

/// The raw values are the server's words for it (`state`).
public enum InvoiceRefund: String, Sendable, Hashable {
    case full = "refunded"
    case partial = "partly_refunded"

    /// Nil when nothing was refunded.
    public init?(status: String?, paidAt: String?, refundedCents: Int?, totalCents: Int?) {
        let back = refundedCents ?? 0
        switch status {
        case "void" where paidAt != nil || back > 0:
            self = .full
        case "paid" where back > 0:
            self = back >= (totalCents ?? 0) ? .full : .partial
        default:
            return nil
        }
    }

    public var label: String {
        switch self {
        case .full: "Refunded"
        case .partial: "Partly refunded"
        }
    }
}

public extension BusinessInvoiceDTO {
    /// The server's own word when it says one, else read from the row.
    var refund: InvoiceRefund? {
        state.flatMap(InvoiceRefund.init(rawValue:))
            ?? InvoiceRefund(status: status, paidAt: paidAt, refundedCents: refundedCents, totalCents: totalCents)
    }

    /// What went back: all of it when refunded in full, also where only the status says so.
    var refundedBackCents: Int {
        refund == .full ? max(refundedCents, totalCents) : refundedCents
    }

    /// The word for it, for the payer: the server's own once their bank sent it back, when "Refunded" isn't the whole of it.
    var refundLabel: String? {
        refundNote == nil ? refund?.label : label ?? RefundNote.cameBack
    }
}

public extension InvoiceDTO {
    var refund: InvoiceRefund? {
        InvoiceRefund(status: status?.lowercased(), paidAt: paidAt, refundedCents: refundedCents, totalCents: totalCents)
    }

    /// The status its pill says: the row's own, or what a refund made of it. Nil on a row without one.
    var shownStatus: String? {
        refund?.rawValue ?? status?.lowercased()
    }

    /// What went back: all of it when refunded in full, also where only the status says so.
    var refundedBackCents: Int {
        refund == .full ? max(refundedCents ?? 0, totalCents ?? 0) : refundedCents ?? 0
    }
}
