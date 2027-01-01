//
//  ItemCardDTOs.swift
//  Pantopus
//
//  What a card shows first (`docs/product/deal-agent/19-short-sheet-contract.md`, section 5), and what is left of a seller's amount after
//  the card fee (`docs/product/deal-agent/17-founder-review.md`, 1.5). Both are the server's: the app works out no difference and no fee.
//

import Foundation

public struct ItemCard: Decodable, Sendable, Hashable {
    public struct Thing: Decodable, Sendable, Hashable {
        public let kind: String?
        public let category: String?
    }

    /// "$230": what whoever pays gives in all.
    public let price: String?
    /// "delivered", "pickup".
    public let priceNote: String?
    /// "$45 below asking", against that listing's own price alone.
    public let difference: String?
    public let photoUrl: String?
    public let thing: Thing?
    public let when: String?
    /// "Electric, confirmed by the seller".
    public let completeLine: String?
    /// Only on the one that is recommended.
    public let why: String?

    private enum CodingKeys: String, CodingKey {
        case price, difference, thing, when, why
        case priceNote = "price_note"
        case photoUrl = "photo_url"
        case completeLine = "complete_line"
    }
}

/// `{ amount_cents, line: "You receive $344.25 after the card fee" }`.
public struct SellerSum: Decodable, Sendable, Hashable {
    public let amountCents: Int?
    public let line: String?

    private enum CodingKeys: String, CodingKey {
        case line
        case amountCents = "amount_cents"
    }
}

/// Beside a seller's preview, for each amount in it.
public struct SellerSums: Decodable, Sendable, Hashable {
    public let ask: SellerSum?
    public let target: SellerSum?
    public let last: SellerSum?
    public let from: SellerSum?
    /// "At least $372, so that you receive $350."
    public let least: SellerSum?
}

/// `POST /api/listings/you-receive`, while an amount is typed. Never in an address: a log can keep one.
public struct YouReceiveBody: Encodable, Sendable, Hashable {
    let cents: [Int]
}

public struct YouReceiveAnswer: Decodable, Sendable {
    public let sums: [SellerSum]
}
