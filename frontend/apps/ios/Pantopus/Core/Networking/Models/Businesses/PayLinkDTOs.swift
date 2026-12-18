//
//  PayLinkDTOs.swift
//  Pantopus
//
//  A payment link's page (`GET /api/pay-links/:token`) and what paying it sends and answers.
//

import Foundation

public struct PayLinkPreviewDTO: Decodable, Sendable, Hashable {
    public let business: Business
    public let lineItems: [Item]
    public let subtotalText: String?
    public let taxText: String?
    public let totalText: String?
    public let memo: String?
    /// "2026-12-24".
    public let dueDate: String?
    /// `open`, `paid`, `void` or `unavailable`.
    public let status: String
    /// The price with its tip choices, while it can be paid.
    public let pay: InvoicePayQuoteDTO?
    public let checkout: Checkout?
    /// This person paid it.
    public let paidScreen: PaidScreenDTO?

    public struct Business: Decodable, Sendable, Hashable {
        public let name: String
        public let username: String?
        public let logoUrl: String?
        public let verified: Bool?
        public let place: String?

        private enum CodingKeys: String, CodingKey {
            case name, username, verified, place
            case logoUrl = "logo_url"
        }
    }

    public struct Item: Decodable, Sendable, Hashable {
        public let description: String
        public let quantity: Int
        public let amountText: String

        private enum CodingKeys: String, CodingKey {
            case description, quantity
            case amountText = "amount_text"
        }
    }

    /// `available`, `held_by_someone_else` or `own_business`, with a sentence for the last two.
    public struct Checkout: Decodable, Sendable, Hashable {
        public let state: String
        public let text: String?
    }

    private enum CodingKeys: String, CodingKey {
        case business, memo, status, pay, checkout
        case lineItems = "line_items"
        case subtotalText = "subtotal_text"
        case taxText = "tax_text"
        case totalText = "total_text"
        case dueDate = "due_date"
        case paidScreen = "paid_screen"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        business = try c.decode(Business.self, forKey: .business)
        status = try c.decode(String.self, forKey: .status)
        lineItems = c.lossyList(Item.self, forKey: .lineItems)
        subtotalText = c.lenient(String.self, forKey: .subtotalText)
        taxText = c.lenient(String.self, forKey: .taxText)
        totalText = c.lenient(String.self, forKey: .totalText)
        memo = c.lenient(String.self, forKey: .memo)
        dueDate = c.lenient(String.self, forKey: .dueDate)
        pay = c.lenient(InvoicePayQuoteDTO.self, forKey: .pay)
        checkout = c.lenient(Checkout.self, forKey: .checkout)
        paidScreen = c.lenient(PaidScreenDTO.self, forKey: .paidScreen)
    }
}

/// `POST /api/pay-links/:token/quote` and `…/pay` body.
public struct PayLinkRequest: Encodable, Sendable {
    public let tipCents: Int
    public let expectedTotalCents: Int?
    public let offerRedemptionId: String?

    private enum CodingKeys: String, CodingKey {
        case tipCents = "tip_cents"
        case expectedTotalCents = "expected_total_cents"
        case offerRedemptionId = "offer_redemption_id"
    }

    public init(tipCents: Int, expectedTotalCents: Int? = nil, offerRedemptionId: String?) {
        self.tipCents = tipCents
        self.expectedTotalCents = expectedTotalCents
        self.offerRedemptionId = offerRedemptionId
    }
}

/// `POST /api/pay-links/:token/confirm` answer.
public struct PayLinkPaidResponse: Decodable, Sendable {
    public let paidScreen: PaidScreenDTO

    private enum CodingKeys: String, CodingKey {
        case paidScreen = "paid_screen"
    }
}

/// `POST /api/pay-links/:token/stop-emails` answer: what to say about it.
public struct PayLinkStoppedResponse: Decodable, Sendable {
    public let text: String
}
