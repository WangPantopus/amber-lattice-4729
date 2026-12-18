//
//  PaidScreenDTO.swift
//  Pantopus
//
//  The green paid screen (`paid_screen`, backend/services/businessMoney/payLinks.js): what was paid, by whom and when,
//  in the server's words. A pay-link's and a counter payment's confirm answer it, to show the staff.
//

import Foundation

public struct PaidScreenDTO: Decodable, Sendable, Hashable {
    /// `paid` or `refunded`.
    public let state: String
    /// "Paid $42.00".
    public let amountText: String
    /// "Ana R."
    public let payer: String?
    /// "Tue, Dec 15 · 4:12 PM", in the business's time zone.
    public let paidText: String?
    public let businessName: String
    public let methodText: String?
    public let lines: [MoneyLineDTO]
    /// "Show this to your staff".
    public let showStaffText: String?
    public let receipt: Receipt?
    public let review: PaidInvoiceReviewDTO?
    public let refundedText: String?
    public let problem: Problem?
    public let reference: String?
    /// The invoice that was paid, for the payer's own PDF receipt.
    public let invoiceId: String?

    /// "Receipt saved in Pantopus Mail"; none while the Mailbox is off.
    public struct Receipt: Decodable, Sendable, Hashable {
        public let text: String
        public let link: String?
    }

    /// "Something's wrong with this payment": the business's chat, with the payment's reference written in.
    public struct Problem: Decodable, Sendable, Hashable {
        public let text: String
        public let businessUserId: String?
        public let prefill: String?

        private enum CodingKeys: String, CodingKey {
            case text, prefill
            case businessUserId = "business_user_id"
        }
    }

    public var isRefunded: Bool {
        state == "refunded"
    }

    private enum CodingKeys: String, CodingKey {
        case state, payer, lines, receipt, review, problem, reference
        case invoiceId = "invoice_id"
        case amountText = "amount_text"
        case paidText = "paid_text"
        case businessName = "business_name"
        case methodText = "method_text"
        case showStaffText = "show_staff_text"
        case refundedText = "refunded_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state) ?? "paid"
        amountText = try c.decode(String.self, forKey: .amountText)
        payer = c.lenient(String.self, forKey: .payer)
        paidText = c.lenient(String.self, forKey: .paidText)
        businessName = c.lenient(String.self, forKey: .businessName) ?? "the business"
        methodText = c.lenient(String.self, forKey: .methodText)
        lines = c.lossyList(MoneyLineDTO.self, forKey: .lines)
        showStaffText = c.lenient(String.self, forKey: .showStaffText)
        receipt = c.lenient(Receipt.self, forKey: .receipt)
        review = c.lenient(PaidInvoiceReviewDTO.self, forKey: .review)
        refundedText = c.lenient(String.self, forKey: .refundedText)
        problem = c.lenient(Problem.self, forKey: .problem)
        reference = c.lenient(String.self, forKey: .reference)
        invoiceId = c.lenient(String.self, forKey: .invoiceId)
    }
}
