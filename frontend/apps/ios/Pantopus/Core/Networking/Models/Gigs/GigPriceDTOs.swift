//
//  GigPriceDTOs.swift
//  Pantopus
//
//  Set prices instead of bidding (docs/product/gigs-set-prices/README.md):
//  how a task's price works, about how long the task takes, and what the
//  poster chose on the composer's price step.
//

import Foundation

/// How a task's price works: the server's `price_style`. The app reads it
/// and never works it out; a reply without one (an older server) keeps the
/// older bidding.
public enum GigPriceStyle: String, Codable, Sendable, Hashable {
    /// The poster's price; helpers say yes to it, or suggest a higher one once.
    case setPrice = "set_price"
    /// The poster's price; the first person with a verified home who accepts has it.
    case needNow = "need_now"
    /// Each helper names a price.
    case quotes
    /// The older bidding. No composer makes one any more.
    case openBids = "open_bids"

    /// The ways to post a new task, in the composer's order.
    public static let choices: [GigPriceStyle] = [.setPrice, .needNow, .quotes]

    public var label: String {
        switch self {
        case .setPrice: "Set a price"
        case .needNow: "Need now"
        case .quotes: "Get quotes"
        case .openBids: "Open to bids"
        }
    }

    public var subcopy: String {
        switch self {
        case .setPrice: "People say yes to it and you pick."
        case .needNow: "The first person with a verified home who accepts gets it."
        case .quotes: "Each person names a price. Best for licensed or large work."
        case .openBids: "Helpers send their own price and you pick."
        }
    }

    /// The same ways while `gig_scope` is on (`docs/product/deal-agent/design-revision-2.html`, 01A). Licensed work keeps
    /// "Get quotes"; it is one kind of task either way.
    func scopeWords(isLicensed: Bool) -> (label: String, line: String) {
        switch self {
        case .setPrice: (label, "People say yes. You pick a helper.")
        case .needNow: (label, "The first eligible verified helper gets it. A card hold is required.")
        case .quotes: (isLicensed ? "Get quotes" : "Get bids", "Each helper names a price. You can compare and counter.")
        case .openBids: (label, subcopy)
        }
    }

    /// The poster named the price, so nobody bids on it.
    public var hasPostersPrice: Bool {
        self == .setPrice || self == .needNow
    }

    /// `engagement_mode` a new task is posted with.
    public var engagementMode: String {
        switch self {
        case .needNow: "instant_accept"
        case .quotes: "quotes"
        case .setPrice, .openBids: "curated_offers"
        }
    }

    /// `pay_type` a new task is posted with.
    public var payType: String {
        hasPostersPrice ? "fixed" : "offers"
    }
}

/// "How long will it take?" on the price step.
public enum GigTaskLength: String, CaseIterable, Codable, Sendable, Hashable {
    case halfHour
    case oneHour
    case twoHours
    case halfDay
    case notSure

    public var label: String {
        switch self {
        case .halfHour: "30 min"
        case .oneHour: "1 hour"
        case .twoHours: "2 hours"
        case .halfDay: "Half a day"
        case .notSure: "Not sure"
        }
    }

    /// `estimated_duration`; "Not sure" sends none.
    public var hours: Double? {
        switch self {
        case .halfHour: 0.5
        case .oneHour: 1
        case .twoHours: 2
        case .halfDay: 4
        case .notSure: nil
        }
    }

    /// As it reads after "for" in the typical range.
    public var words: String {
        switch self {
        case .halfHour: "about 30 minutes"
        case .oneHour: "about an hour"
        case .twoHours: "about 2 hours"
        case .halfDay: "about half a day"
        case .notSure: ""
        }
    }

    /// The choice nearest to an estimate in hours; none for more than six, as on the server.
    public static func nearest(to hours: Double) -> GigTaskLength? {
        guard hours > 0, hours <= 6 else { return nil }
        return allCases.filter { $0.hours != nil }.min { abs(($0.hours ?? 0) - hours) < abs(($1.hours ?? 0) - hours) }
    }
}

/// What the poster chose on the price step.
public struct GigPriceChoice: Codable, Sendable, Hashable {
    public var length: GigTaskLength?
    /// Nil until the poster picks one or moves on: the first choice for the kind of work applies.
    public var style: GigPriceStyle?
    /// Dollars, as typed.
    public var price: String
    /// The saved card a Need now price is held on (an `id` from `GET /api/payments/methods`).
    public var cardId: String?

    public init(length: GigTaskLength? = nil, style: GigPriceStyle? = nil, price: String = "", cardId: String? = nil) {
        self.length = length
        self.style = style
        self.price = price
        self.cardId = cardId
    }

    /// The price in dollars and cents; nil until it is above 0.
    public var amount: Double? {
        guard let value = Double(price.trimmingCharacters(in: .whitespacesAndNewlines)), value.isFinite else { return nil }
        let rounded = (value * 100).rounded() / 100
        return rounded > 0 ? rounded : nil
    }

    /// Whether a task can be posted this way: a price where the poster names it, and a card for Need now.
    public func isComplete(for style: GigPriceStyle) -> Bool {
        guard style.hasPostersPrice else { return true }
        return amount != nil && (style != .needNow || cardId != nil)
    }
}

extension KeyedDecodingContainer {
    /// A draft an older build kept has no price step like this one: it opens with nothing chosen.
    func decode(_ type: GigPriceChoice.Type, forKey key: Key) throws -> GigPriceChoice {
        try decodeIfPresent(type, forKey: key) ?? GigPriceChoice()
    }
}

/// `next` on the reply to a new price the poster agreed to: accept the
/// helper's offer, which is waiting at that price.
public struct GigNewPriceNextStep: Decodable, Sendable, Hashable {
    /// "accept_offer"
    public let action: String?
    public let bidId: String?
    public let amount: Double?

    enum CodingKeys: String, CodingKey {
        case action, amount
        case bidId = "bid_id"
    }
}
