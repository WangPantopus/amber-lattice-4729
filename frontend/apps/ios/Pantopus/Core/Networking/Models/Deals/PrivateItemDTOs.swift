//
//  PrivateItemDTOs.swift
//  Pantopus
//
//  Something for sale that only verified neighbors it fits can see (`docs/product/deal-agent/08-private-matches-contract.md`). Who offers
//  it, where it is and how many wanted to know isn't in any answer, and is never written down here: not in a log, a widget or a link.
//

import Foundation

/// Which thing it is, whoever may see it: two that look alike are two things.
public struct ItemRef: Codable, Sendable, Hashable {
    /// `listing` or `private`.
    public let type: String
    public let id: String

    public init(type: String, id: String) {
        self.type = type
        self.id = id
    }

    public static func privately(_ id: String) -> ItemRef {
        ItemRef(type: "private", id: id)
    }

    public var isPrivate: Bool {
        type == "private"
    }

    /// Both kinds have the same calls for what was confirmed, asked and offered, each under its own address: `/api/listings/<this>/…`.
    public var address: String {
        isPrivate ? "private/\(id)" : id
    }
}

/// `PUT /api/listings/private/:id/item`: everything its owner confirms about it now. Hours aren't part of it.
public struct PrivateFactsBody: Encodable, Sendable, Hashable {
    let kind: String
    let facts: [String: ItemFactValue]
}

/// What the offer form on a private thing's own page starts with.
public struct PrivateOfferStart: Decodable, Sendable, Hashable {
    public struct Window: Decodable, Sendable, Hashable {
        public let startAt: String
        public let endAt: String

        private enum CodingKeys: String, CodingKey {
            case startAt = "start_at"
            case endAt = "end_at"
        }
    }

    public let amountCents: Int?
    public let window: Window?

    private enum CodingKeys: String, CodingKey {
        case window
        case amountCents = "amount_cents"
    }
}

public struct PrivatePhoto: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let url: String
}
