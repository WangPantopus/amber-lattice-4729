//
//  OffersDTOs.swift
//  Pantopus
//
//  Decoder shapes for `/api/gigs/my-bids` and `/api/gigs/received-offers`.
//  The two responses are similar but not identical — the received-offers
//  payload also inlines the bidder user, and the my-bids payload exposes
//  the counter-offer + withdrawal fields we need to derive the row's
//  status chip.
//

import Foundation

// MARK: - Top-level responses

public struct MyBidsResponse: Decodable, Sendable {
    public let bids: [BidDTO]
    public let total: Int?

    enum CodingKeys: String, CodingKey {
        case bids, total
    }
}

public struct ReceivedOffersResponse: Decodable, Sendable {
    public let offers: [BidDTO]
    public let total: Int?

    enum CodingKeys: String, CodingKey {
        case offers, total
    }
}

// MARK: - Bid (shared shape across both endpoints)

/// One bid as returned by `/api/gigs/my-bids` and `/api/gigs/received-offers`.
/// The Sent endpoint omits `bidder` (the current user is the bidder); the
/// Received endpoint inlines the bidder's identity card. Counter / expiry
/// fields are present on the Sent payload only, but kept optional here so
/// the same DTO works for both tabs.
public struct BidDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let gigId: String?
    public let userId: String?
    public let bidAmount: Double?
    public let message: String?
    public let proposedTime: String?
    public let status: String?
    public let createdAt: String?
    public let updatedAt: String?
    public let expiresAt: String?
    public let counterAmount: Double?
    public let counterStatus: String?
    public let counteredAt: String?
    public let withdrawnAt: String?
    public let withdrawalReason: String?
    public let gig: BidGigDTO?
    public let bidder: BidderUserDTO?

    // MARK: - P3 backend-prep fields (see docs/mobile/pantopus-t5-notes.md §1.10).

    // Optional decoders for the competition signals the buildout plan
    // promised. While the backend prep PR is still pending these come
    // back as `nil`, the row mapper falls back to the neutral "Pending"
    // chip. When the backend ships `shortlisted`, `your_rank`, and
    // `top_price`, the row mapper will start emitting the "Shortlisted",
    // "Top bid", and "Outbid" chips automatically — no code change.

    /// True when the gig poster has shortlisted this bid. Backend-driven
    /// signal; cannot be derived client-side from `my-bids` alone.
    public let shortlisted: Bool?
    /// 1-indexed rank of this bid against its peer bids on the same gig.
    /// `1` = highest bid (or by whatever ranking the buyer's perspective
    /// uses); `> 1` = outbid. Requires backend enrichment.
    public let yourRank: Int?
    /// Highest peer bid amount on the same gig. Combined with
    /// `your_rank`, surfaces the "Outbid" chip.
    public let topPrice: Double?
    /// The task's price when this offer was made; nil on older bids and
    /// wherever the task had no set price.
    public let postedPrice: Double?
    /// The server's word for a suggested price, where a reply carries it.
    private let suggestsPrice: Bool?
    /// The helper's own time, and what the bid says about the task's rows (`gig_scope`).
    public let startsAt: String?
    public let endsAt: String?
    public let scope: GigBidScope?
    /// `complete`, `partial`, `unknown` or `none`; nil on a task from before the list.
    public let scopeState: String?
    /// The task changed after this bid: it waits until the helper has confirmed it.
    public let scopeOutdated: Bool?
    /// The rows a waiting counter-offer also asks for.
    public let counterInclude: [GigCounterInclude]?
    /// What the poster wrote with a counter-offer.
    public let counterMessage: String?
    /// "Pantopus, for you": it said yes for this helper, who hasn't changed it since.
    public var byLine: String?
    /// Where it stands, in the server's one word; nil on a task from before the list of what it includes.
    public var badge: DealBadge?
    /// Pantopus is asking the poster's bank for this helper, who can still withdraw until the answer is there.
    var canWithdraw: Bool?

    public init(
        id: String,
        gigId: String? = nil,
        userId: String? = nil,
        bidAmount: Double? = nil,
        message: String? = nil,
        proposedTime: String? = nil,
        status: String? = nil,
        createdAt: String? = nil,
        updatedAt: String? = nil,
        expiresAt: String? = nil,
        counterAmount: Double? = nil,
        counterStatus: String? = nil,
        counteredAt: String? = nil,
        withdrawnAt: String? = nil,
        withdrawalReason: String? = nil,
        gig: BidGigDTO? = nil,
        bidder: BidderUserDTO? = nil,
        shortlisted: Bool? = nil,
        yourRank: Int? = nil,
        topPrice: Double? = nil,
        postedPrice: Double? = nil,
        suggestsPrice: Bool? = nil,
        startsAt: String? = nil,
        endsAt: String? = nil,
        scope: GigBidScope? = nil,
        scopeState: String? = nil,
        scopeOutdated: Bool? = nil,
        counterInclude: [GigCounterInclude]? = nil,
        counterMessage: String? = nil
    ) {
        self.id = id
        self.gigId = gigId
        self.userId = userId
        self.bidAmount = bidAmount
        self.message = message
        self.proposedTime = proposedTime
        self.status = status
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.expiresAt = expiresAt
        self.counterAmount = counterAmount
        self.counterStatus = counterStatus
        self.counteredAt = counteredAt
        self.withdrawnAt = withdrawnAt
        self.withdrawalReason = withdrawalReason
        self.gig = gig
        self.bidder = bidder
        self.shortlisted = shortlisted
        self.yourRank = yourRank
        self.topPrice = topPrice
        self.postedPrice = postedPrice
        self.suggestsPrice = suggestsPrice
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.scope = scope
        self.scopeState = scopeState
        self.scopeOutdated = scopeOutdated
        self.counterInclude = counterInclude
        self.counterMessage = counterMessage
    }

    /// The helper suggested another price than the posted one.
    public var isSuggestedPrice: Bool {
        if let suggestsPrice { return suggestsPrice }
        guard let postedPrice, let bidAmount else { return false }
        return postedPrice != bidAmount
    }

    /// While it is being paid the server says whether Withdraw stands beside it.
    var canWithdrawWhilePaidFor: Bool {
        status?.lowercased() == "pending_payment" && canWithdraw == true
    }

    enum CodingKeys: String, CodingKey {
        case id, message, status, gig, bidder, shortlisted, badge
        case gigId = "gig_id"
        case userId = "user_id"
        case bidAmount = "bid_amount"
        case proposedTime = "proposed_time"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case expiresAt = "expires_at"
        case counterAmount = "counter_amount"
        case counterStatus = "counter_status"
        case counteredAt = "countered_at"
        case withdrawnAt = "withdrawn_at"
        case withdrawalReason = "withdrawal_reason"
        case yourRank = "your_rank"
        case topPrice = "top_price"
        case postedPrice = "posted_price"
        case suggestsPrice = "is_suggested_price"
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case scope
        case scopeState = "scope_state"
        case scopeOutdated = "scope_outdated"
        case counterInclude = "counter_include"
        case counterMessage = "counter_message"
        case byLine = "by_line"
        case canWithdraw = "can_withdraw"
    }
}

/// Inlined gig summary on each bid. Mirrors the `Gig` columns the
/// backend selects (`id, title, description, price, category, status,
/// user_id`).
public struct BidGigDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String?
    public let description: String?
    public let price: Double?
    public let category: String?
    public let status: String?
    public let userId: String?

    enum CodingKeys: String, CodingKey {
        case id, title, description, price, category, status
        case userId = "user_id"
    }
}

/// Inlined bidder identity on Received-offers rows. Mirrors the `User`
/// columns the backend selects (`id, username, name, first_name,
/// profile_picture_url, city, state`).
public struct BidderUserDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// The bidder's Local Profile name, as on the task's bid list.
    public let displayName: String?
    public let username: String?
    public let name: String?
    public let firstName: String?
    public let profilePictureUrl: String?
    public let city: String?
    public let state: String?

    enum CodingKeys: String, CodingKey {
        case id, displayName, username, name, city, state
        case firstName = "first_name"
        case profilePictureUrl = "profile_picture_url"
    }
}
