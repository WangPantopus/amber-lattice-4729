//
//  ListingTradeDTOs.swift
//  Pantopus
//
//  A trade as the server tells it to one of its two (`docs/product/trades/api.md`).
//

import Foundation

public struct TradePersonDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let userId: String?
    public let displayName: String?
    public let handle: String?
    public let avatarUrl: String?

    /// Who a message or their profile is for.
    public var personId: String? {
        id ?? userId
    }
}

/// One item in a trade. A deleted one has only its id and `available: false`.
public struct TradeThingDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String?
    public let price: Double?
    public let isFree: Bool?
    public let mediaUrl: String?
    public let status: String?
    /// On sale now.
    public let available: Bool?
    /// Marked sold in the step that ended this trade, and not in a later sale.
    public let soldWithTrade: Bool?

    public var isOnSale: Bool {
        available == true
    }

    /// Sold by this very trade. An older server doesn't say: then by its state.
    public var isSoldByTrade: Bool {
        status == "sold" && soldWithTrade != false
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, price, status, available
        case isFree = "is_free"
        case mediaUrl = "media_url"
        case soldWithTrade = "sold_with_trade"
    }
}

public struct ListingTradeDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Swap: Decodable, Sendable, Hashable {
        public let saidByMe: Bool?
        public let saidByThem: Bool?
        /// When the first of the two said it.
        public let saidAt: String?
        /// When it ends as swapped if the other one doesn't answer.
        public let endsAt: String?

        private enum CodingKeys: String, CodingKey {
            case saidByMe = "said_by_me"
            case saidByThem = "said_by_them"
            case saidAt = "said_at"
            case endsAt = "ends_at"
        }
    }

    public let id: String
    public let status: String
    /// With `cancelled`: `taken_back`, `no_answer` or `called_off`.
    public let ended: String?
    /// `owner`: it is for my item. `proposer`: I offered it.
    public let side: String
    public let otherPerson: TradePersonDTO?
    public let targetListing: TradeThingDTO
    public let offeredListings: [TradeThingDTO]
    /// Dollars the proposer adds, 0 for none. No money moves through Pantopus.
    public let cashSupplement: Double?
    public let message: String?
    public let createdAt: String?
    public let respondedAt: String?
    public let completedAt: String?
    public let reviewedByMe: Bool?
    /// Only with `completed`: `confirmed`, or `no_answer` (only one said "swapped" and 7 days passed).
    public let finished: String?
    public let swap: Swap?
    /// What this person may ask for now. A button is drawn only when its word is here.
    public let can: [String]?

    public var isMine: Bool {
        side == "proposer"
    }

    public func allows(_ word: String) -> Bool {
        can?.contains(word) == true
    }

    private enum CodingKeys: String, CodingKey {
        case id, status, ended, side, message, swap, can
        case otherPerson = "other_person"
        case targetListing = "target_listing"
        case offeredListings = "offered_listings"
        case cashSupplement = "cash_supplement"
        case createdAt = "created_at"
        case respondedAt = "responded_at"
        case completedAt = "completed_at"
        case reviewedByMe = "reviewed_by_me"
        case finished
    }
}

public struct ListingTradesResponse: Decodable, Sendable, Hashable {
    public let trades: [ListingTradeDTO]?
}

public struct ProposeTradeBody: Encodable, Sendable {
    public let offeredListingIds: [String]
    public let message: String?
    public let cashSupplement: Double?
}
