//
//  ItemGoalDTOs.swift
//  Pantopus
//
//  "Find it for me" and "Sell with Pantopus" (`docs/product/deal-agent/07-items-contract.md`, sections 7, 8 and 10): what a buyer or a
//  seller sets, and what was found. A limit, an aim and a minimum go only to the server and come back only to their owner: they are
//  never logged, counted, kept or sent anywhere else.
//

import Foundation

/// What a buyer needs of the kind's own list: an answer, at least a number, or at most a size.
public struct ItemMust: Codable, Sendable, Hashable {
    /// One side is enough.
    public struct Most: Codable, Sendable, Hashable {
        public var wide: Double?
        public var deep: Double?
        public var tall: Double?

        private enum CodingKeys: String, CodingKey {
            case wide = "w"
            case deep = "d"
            case tall = "h"
        }
    }

    public let key: String
    public var value: String?
    public var min: Int?
    public var max: Most?
}

public struct BuyerTerms: Codable, Sendable, Hashable {
    public var level: String
    public var savedSearchId: String?
    /// A quiet heads-up given to it, private matches included.
    public var watchId: String?
    public var query: String?
    public var category: String?
    /// Nil: what the words mean.
    public var kind: String?
    public var must: [ItemMust]
    /// The least that will do.
    public var condition: String?
    /// `delivery`, `pickup` or `either`.
    public var handoff: String
    public var by: String?
    public var radiusMiles: Int?
    public var limitCents: Int?
    public var priority: DealPriority
    /// Nil until someone picks a time: the server's own then applies.
    public var until: String?
    /// Asks sellers what their listing doesn't say. Nil until the person moves the switch: the level decides.
    public var ask: Bool?
    /// What more it may cost to have it brought, or today: only for what comes first among those that fit.
    public var worthDeliveryCents: Int?
    public var worthTodayCents: Int?
    /// This server knows the two above.
    public private(set) var knowsWorth = false
    public var targetCents: Int?
    public var lastCents: Int?
    /// What the same day is worth.
    public var sameDayCents: Int?
    public var canLoad: Bool
    public var perDay: Int
    /// The clock at their home, as the server says it.
    public private(set) var zone: String?
    /// The price limit of a saved search counts wherever the field is left out.
    var saysLimit = true
    var rest = DealTermsRest()

    public init(query: String? = nil, category: String? = nil, savedSearchId: String? = nil, watchId: String? = nil) {
        level = DealLevel.assist.rawValue
        self.savedSearchId = savedSearchId
        self.watchId = watchId
        self.query = query
        self.category = category
        must = []
        handoff = "either"
        priority = .bestValue
        canLoad = false
        perDay = 3
        // Its own distance and price limit are filled in where these are left out.
        saysLimit = savedSearchId == nil && watchId == nil
        radiusMiles = saysLimit ? 10 : nil
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case role, level, query, category, kind, must, condition, handoff, by, priority, until, ask, zone
        case savedSearchId = "saved_search_id"
        case watchId = "watch_id"
        case radiusMiles = "radius_miles"
        case limitCents = "limit_cents"
        case targetCents = "target_cents"
        case lastCents = "last_cents"
        case sameDayCents = "same_day_cents"
        case worthDeliveryCents = "worth_delivery_cents"
        case worthTodayCents = "worth_today_cents"
        case canLoad = "can_load"
        case perDay = "per_day"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        level = try box.decodeIfPresent(String.self, forKey: .level) ?? DealLevel.assist.rawValue
        savedSearchId = try box.decodeIfPresent(String.self, forKey: .savedSearchId)
        watchId = try box.decodeIfPresent(String.self, forKey: .watchId)
        query = try box.decodeIfPresent(String.self, forKey: .query)
        category = try box.decodeIfPresent(String.self, forKey: .category)
        kind = try box.decodeIfPresent(String.self, forKey: .kind)
        must = try box.decodeIfPresent([ItemMust].self, forKey: .must) ?? []
        condition = try box.decodeIfPresent(String.self, forKey: .condition)
        handoff = try box.decodeIfPresent(String.self, forKey: .handoff) ?? "either"
        by = try box.decodeIfPresent(String.self, forKey: .by)
        radiusMiles = try box.decodeIfPresent(Int.self, forKey: .radiusMiles)
        limitCents = try box.decodeIfPresent(Int.self, forKey: .limitCents)
        priority = (try? box.decodeIfPresent(DealPriority.self, forKey: .priority)) ?? .bestValue
        until = try box.decodeIfPresent(String.self, forKey: .until)
        ask = try box.decodeIfPresent(Bool.self, forKey: .ask)
        worthDeliveryCents = try box.decodeIfPresent(Int.self, forKey: .worthDeliveryCents)
        worthTodayCents = try box.decodeIfPresent(Int.self, forKey: .worthTodayCents)
        knowsWorth = box.contains(.worthDeliveryCents)
        targetCents = try box.decodeIfPresent(Int.self, forKey: .targetCents)
        lastCents = try box.decodeIfPresent(Int.self, forKey: .lastCents)
        sameDayCents = try box.decodeIfPresent(Int.self, forKey: .sameDayCents)
        canLoad = try box.decodeIfPresent(Bool.self, forKey: .canLoad) ?? false
        perDay = try box.decodeIfPresent(Int.self, forKey: .perDay) ?? 3
        zone = try box.decodeIfPresent(String.self, forKey: .zone)
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(level, forKey: .level)
        try box.encode(savedSearchId, forKey: .savedSearchId)
        try box.encodeIfPresent(watchId, forKey: .watchId)
        try box.encodeIfPresent(query, forKey: .query)
        try box.encodeIfPresent(category, forKey: .category)
        try box.encodeIfPresent(kind, forKey: .kind)
        try box.encode(must, forKey: .must)
        try box.encodeIfPresent(condition, forKey: .condition)
        try box.encode(handoff, forKey: .handoff)
        try box.encodeIfPresent(by, forKey: .by)
        try box.encodeIfPresent(radiusMiles, forKey: .radiusMiles)
        if saysLimit { try box.encode(limitCents, forKey: .limitCents) }
        try box.encode(priority, forKey: .priority)
        try box.encodeIfPresent(until, forKey: .until)
        try box.encodeIfPresent(ask, forKey: .ask)
        try box.encodeIfPresent(worthDeliveryCents, forKey: .worthDeliveryCents)
        try box.encodeIfPresent(worthTodayCents, forKey: .worthTodayCents)
        guard level == DealLevel.negotiate.rawValue else { return }
        try box.encodeIfPresent(targetCents, forKey: .targetCents)
        try box.encodeIfPresent(lastCents, forKey: .lastCents)
        try box.encodeIfPresent(sameDayCents, forKey: .sameDayCents)
        try box.encode(canLoad, forKey: .canLoad)
        try box.encode(perDay, forKey: .perDay)
    }
}

public struct SellerTerms: Codable, Sendable, Hashable {
    /// One automatic yes, from this price for the item. Off is what a new permission starts with.
    public struct Automatic: Codable, Sendable, Hashable {
        public var fromCents: Int

        private enum CodingKeys: String, CodingKey {
            case fromCents = "from_cents"
        }
    }

    public var level: String
    /// The least after fees, for the item alone.
    public var minNetCents: Int?
    public var by: String?
    /// `buyer`, `seller` or nil for left open.
    public var loading: String?
    /// Left out, what is remembered may stand in; once the sheet has shown it, "Leave open" is an answer too.
    var saysLoading = false
    /// `fast`, `balanced` or `top`.
    public var strategy: String
    public var until: String?
    public var targetCents: Int?
    public var lastCents: Int?
    public var auto: Automatic?
    /// Which item; the server's to say.
    public private(set) var listingId: String?
    /// The clock where the item is, as the server says it.
    public private(set) var zone: String?
    var rest = DealTermsRest()

    public init() {
        level = DealLevel.assist.rawValue
        strategy = "balanced"
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case role, level, by, loading, strategy, until, auto, zone
        case minNetCents = "min_net_cents"
        case targetCents = "target_cents"
        case lastCents = "last_cents"
        case listingId = "listing_id"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        level = try box.decodeIfPresent(String.self, forKey: .level) ?? DealLevel.assist.rawValue
        minNetCents = try box.decodeIfPresent(Int.self, forKey: .minNetCents)
        by = try box.decodeIfPresent(String.self, forKey: .by)
        loading = try box.decodeIfPresent(String.self, forKey: .loading)
        strategy = try box.decodeIfPresent(String.self, forKey: .strategy) ?? "balanced"
        until = try box.decodeIfPresent(String.self, forKey: .until)
        targetCents = try box.decodeIfPresent(Int.self, forKey: .targetCents)
        lastCents = try box.decodeIfPresent(Int.self, forKey: .lastCents)
        auto = try box.decodeIfPresent(Automatic.self, forKey: .auto)
        listingId = try box.decodeIfPresent(String.self, forKey: .listingId)
        zone = try box.decodeIfPresent(String.self, forKey: .zone)
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(level, forKey: .level)
        try box.encodeIfPresent(minNetCents, forKey: .minNetCents)
        try box.encodeIfPresent(by, forKey: .by)
        if saysLoading { try box.encode(loading, forKey: .loading) } else { try box.encodeIfPresent(loading, forKey: .loading) }
        try box.encode(strategy, forKey: .strategy)
        try box.encodeIfPresent(until, forKey: .until)
        try box.encodeIfPresent(auto, forKey: .auto)
        guard level != DealLevel.assist.rawValue else { return }
        try box.encodeIfPresent(targetCents, forKey: .targetCents)
        try box.encodeIfPresent(lastCents, forKey: .lastCents)
    }
}

/// Something that fits, or would if its listing said more (`fit`: "ask"). Its full price stands where it is known.
public struct ItemMatch: Decodable, Sendable, Hashable, Identifiable {
    /// "Electric, confirmed by the seller".
    public struct Has: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let line: String

        public var id: String {
            key
        }
    }

    public struct Missing: Decodable, Sendable, Hashable {
        public let key: String
        public let question: String
    }

    public let listingId: String?
    public let title: String
    public let fit: String?
    /// "$255 delivered Friday".
    public let headline: String?
    public let totalCents: Int?
    public let condition: String?
    public let whenLine: String?
    public let placeLine: String?
    public let has: [Has]
    public let missing: [Missing]
    /// This reader asked already.
    public let asked: Bool
    public let why: String?
    /// What they typed that the listing doesn't say: "standing". It left nothing out.
    public let wordsMissing: [String]
    /// The seller's own price and hour, for the review.
    public let terms: ItemTerms?
    /// Which one it is. Nil from a server without private matches: then it is a listing.
    public let ref: ItemRef?
    /// "Private match", or nil.
    public let audienceLine: String?
    public let photos: [PrivatePhoto]
    /// "From a verified neighbor". Who it is isn't said anywhere.
    public let ownerLine: String?
    public let offer: PrivateOfferStart?
    public let card: ItemCard?

    public var id: String {
        ref?.id ?? listingId ?? title
    }

    /// Only people it fits can see it: its page and its offers are its own.
    public var privateId: String? {
        ref.flatMap { $0.isPrivate ? $0.id : nil }
    }

    public var fits: Bool {
        fit != "ask"
    }

    private enum CodingKeys: String, CodingKey {
        case title, fit, headline, condition, has, missing, asked, why, terms, ref, photos, offer, card
        case audienceLine = "audience_line"
        case ownerLine = "owner_line"
        case listingId = "listing_id"
        case totalCents = "total_cents"
        case whenLine = "when_line"
        case placeLine = "place_line"
        case wordsMissing = "words_missing"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        listingId = try box.decodeIfPresent(String.self, forKey: .listingId)
        title = try box.decode(String.self, forKey: .title)
        fit = try box.decodeIfPresent(String.self, forKey: .fit)
        headline = try box.decodeIfPresent(String.self, forKey: .headline)
        totalCents = try box.decodeIfPresent(Int.self, forKey: .totalCents)
        condition = try box.decodeIfPresent(String.self, forKey: .condition)
        whenLine = try box.decodeIfPresent(String.self, forKey: .whenLine)
        placeLine = try box.decodeIfPresent(String.self, forKey: .placeLine)
        has = try box.decodeIfPresent([Has].self, forKey: .has) ?? []
        missing = try box.decodeIfPresent([Missing].self, forKey: .missing) ?? []
        asked = try box.decodeIfPresent(Bool.self, forKey: .asked) ?? false
        why = try box.decodeIfPresent(String.self, forKey: .why)
        wordsMissing = try box.decodeIfPresent([String].self, forKey: .wordsMissing) ?? []
        terms = try box.decodeIfPresent(ItemTerms.self, forKey: .terms)
        ref = try box.decodeIfPresent(ItemRef.self, forKey: .ref)
        audienceLine = try box.decodeIfPresent(String.self, forKey: .audienceLine)
        photos = try box.decodeIfPresent([PrivatePhoto].self, forKey: .photos) ?? []
        ownerLine = try box.decodeIfPresent(String.self, forKey: .ownerLine)
        offer = try box.decodeIfPresent(PrivateOfferStart.self, forKey: .offer)
        card = try box.decodeIfPresent(ItemCard.self, forKey: .card)
    }
}

/// 03B: what stands on top. `match` is the best one at the seller's own price; `suggested` and `settled` come from a discussion.
public struct ItemProposal: Decodable, Sendable, Hashable {
    public struct Talk: Decodable, Sendable, Hashable {
        public let id: String
    }

    public let kind: String
    public let listingId: String?
    /// "$230 delivered Saturday".
    public let title: String
    /// "Height-adjustable desk".
    public let name: String
    /// "Matches your requirements", or "Not all you asked for".
    public let needsTitle: String?
    public let needsLine: String?
    public let rows: [DealRowDTO]
    public let whyTitle: String?
    public let why: String?
    public let note: String?
    /// "Review offer", "Review agreement".
    public let button: String
    public let terms: ItemTerms?
    public let talk: Talk?
    /// Where a person suggested or settled something; a match nobody spoke about has none.
    public let badge: DealBadge?
    public let ref: ItemRef?
    /// "Private match", or nil.
    public let audienceLine: String?
    public let offer: PrivateOfferStart?
    public let card: ItemCard?

    /// Only people it fits can see it: its page and its offers are its own.
    public var privateId: String? {
        ref.flatMap { $0.isPrivate ? $0.id : nil }
    }

    private enum CodingKeys: String, CodingKey {
        case kind, title, name, rows, why, note, button, terms, talk, badge, ref, offer, card
        case audienceLine = "audience_line"
        case listingId = "listing_id"
        case needsTitle = "needs_title"
        case needsLine = "needs_line"
        case whyTitle = "why_title"
    }
}

/// One of their own offers, on their search's page.
public struct ItemOwnOffer: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let listingId: String?
    public let title: String
    public let status: String
    public let line: String
    public let note: String?
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?
    public let ref: ItemRef?

    /// Only people it fits can see it.
    public var privateId: String? {
        ref.flatMap { $0.isPrivate ? $0.id : nil }
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, status, line, note, badge, ref
        case listingId = "listing_id"
    }
}

/// What a buyer's or a seller's page has beside every deal's.
public struct ItemGoalPage: Decodable, Sendable, Hashable {
    public let proposal: ItemProposal?
    public let matches: [ItemMatch]
    /// Would fit, but the listing doesn't say.
    public let ask: [ItemMatch]
    public let offers: [ItemOwnOffer]
    public let talks: [ItemTalkItem]
    /// The item a seller's is about: `listingId` where it is a public one.
    public let ref: ItemRef?
    public let listingId: String?
    public let countLine: String?
    public let recommendation: ItemInbox.Recommendation?
    public let noPick: String?
    public let best: ItemInboxOffer?
    public let evidence: ItemInbox.Evidence?
    /// "This includes private matches near your home. Their owners never learn that you're looking."
    public let privateLine: String?

    private enum CodingKeys: String, CodingKey {
        case proposal, matches, ask, offers, talks, recommendation, best, evidence, ref
        case privateLine = "private_line"
        case listingId = "listing_id"
        case countLine = "count_line"
        case noPick = "no_pick"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        proposal = try box.decodeIfPresent(ItemProposal.self, forKey: .proposal)
        matches = try box.decodeIfPresent([ItemMatch].self, forKey: .matches) ?? []
        ask = try box.decodeIfPresent([ItemMatch].self, forKey: .ask) ?? []
        offers = try box.decodeIfPresent([ItemOwnOffer].self, forKey: .offers) ?? []
        talks = try box.decodeIfPresent([ItemTalkItem].self, forKey: .talks) ?? []
        listingId = try box.decodeIfPresent(String.self, forKey: .listingId)
        ref = try box.decodeIfPresent(ItemRef.self, forKey: .ref) ?? listingId.map { ItemRef(type: "listing", id: $0) }
        countLine = try box.decodeIfPresent(String.self, forKey: .countLine)
        recommendation = try box.decodeIfPresent(ItemInbox.Recommendation.self, forKey: .recommendation)
        noPick = try box.decodeIfPresent(String.self, forKey: .noPick)
        best = try box.decodeIfPresent(ItemInboxOffer.self, forKey: .best)
        evidence = try box.decodeIfPresent(ItemInbox.Evidence.self, forKey: .evidence)
        privateLine = try box.decodeIfPresent(String.self, forKey: .privateLine)
    }
}

/// Beside every preview, for a seller: what each strategy means, and one automatic yes.
public struct ItemStrategy: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let line: String
}

public struct ItemAutomatic: Decodable, Sendable, Hashable {
    /// "Say yes for me".
    public let title: String
    public let line: String
    public let offered: Bool
    public let why: String?
    /// A helper's: how many jobs at most can be chosen.
    public let most: Int?
}

/// The listing in the form, as far as it says what instructions for it would mean. Nothing of it is stored.
public struct ItemListingDraft: Encodable, Sendable, Hashable {
    let title: String
    let category: String
    let kind: String?
    let price: Double?
    let handoff: ItemHandoff?
}
