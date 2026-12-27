//
//  CustomerTransactionDTOs.swift
//  Pantopus
//
//  `GET /api/me/transactions`: invoices, payment links, counter payments, bookings, quotes, packages and paid plans as
//  one kind of row. Every amount, day and state comes with its words; the app draws those and works out nothing.
//

import Foundation

public struct CustomerTransactionsResponse: Decodable, Sendable {
    public let items: [CustomerTransactionDTO]
    public let nextCursor: String?
    /// How many wait for this person; on the first page only.
    public let actionNeededCount: Int?

    private enum CodingKeys: String, CodingKey {
        case items
        case nextCursor = "next_cursor"
        case actionNeededCount = "action_needed_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.lossyList(CustomerTransactionDTO.self, forKey: .items)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
        actionNeededCount = c.lenient(Int.self, forKey: .actionNeededCount)
    }
}

public struct CustomerTransactionDTO: Decodable, Sendable, Identifiable {
    /// "invoice:<id>": one per row of the list.
    public let key: String
    /// `invoice`, `booking`, `quote`, `package` or `plan`.
    public let kind: String
    public let itemId: String
    public let kindText: String?
    public let title: String
    public let business: Party?
    public let status: String
    public let statusText: String
    public let detailText: String?
    public let dateText: String?
    public let startsAt: String?
    public let whenText: String?
    public let amountText: String?
    public let refundedText: String?
    /// What became of a refund their bank sent back; `detailText` says the same.
    public let refundNote: String?
    public let action: Action?
    public let canReview: Bool
    public let review: Review?
    public let receipts: [Receipt]
    /// The paper there is before anything is paid: an unpaid invoice's or a quote's.
    public let pdfUrl: String?
    public let deepLink: String?

    public var id: String {
        key
    }

    public struct Party: Decodable, Sendable {
        public let id: String?
        public let name: String?
    }

    /// What waits for this person: `pay`, `pay_booking`, `answer_quote` or `answer_new_time`, in the server's words.
    public struct Action: Decodable, Sendable {
        public let key: String
        public let text: String
    }

    public struct Review: Decodable, Sendable {
        public let post: [String: String]
        public let prompt: String?
    }

    public struct Receipt: Decodable, Sendable {
        public let label: String?
        public let url: String
    }

    private enum CodingKeys: String, CodingKey {
        case key, kind, title, business, status, action, review, receipts
        case itemId = "id"
        case kindText = "kind_text"
        case statusText = "status_text"
        case detailText = "detail_text"
        case dateText = "date_text"
        case startsAt = "starts_at"
        case whenText = "when_text"
        case amountText = "amount_text"
        case refundedText = "refunded_text"
        case refundNote = "refund_note"
        case canReview = "can_review"
        case pdfUrl = "pdf_url"
        case deepLink = "deep_link"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        kind = try c.decode(String.self, forKey: .kind)
        itemId = try c.decode(String.self, forKey: .itemId)
        title = c.lenient(String.self, forKey: .title) ?? "Payment"
        kindText = c.lenient(String.self, forKey: .kindText)
        business = c.lenient(Party.self, forKey: .business)
        status = c.lenient(String.self, forKey: .status) ?? ""
        statusText = c.lenient(String.self, forKey: .statusText) ?? ""
        detailText = c.lenient(String.self, forKey: .detailText)
        dateText = c.lenient(String.self, forKey: .dateText)
        startsAt = c.lenient(String.self, forKey: .startsAt)
        whenText = c.lenient(String.self, forKey: .whenText)
        amountText = c.lenient(String.self, forKey: .amountText)
        refundedText = c.lenient(String.self, forKey: .refundedText)
        refundNote = c.lenient(String.self, forKey: .refundNote)
        action = c.lenient(Action.self, forKey: .action)
        canReview = c.lenient(Bool.self, forKey: .canReview) ?? false
        review = c.lenient(Review.self, forKey: .review)
        receipts = c.lossyList(Receipt.self, forKey: .receipts)
        pdfUrl = c.lenient(String.self, forKey: .pdfUrl)
        deepLink = c.lenient(String.self, forKey: .deepLink)
    }
}
