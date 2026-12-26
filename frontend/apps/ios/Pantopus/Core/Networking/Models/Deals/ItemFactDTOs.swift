//
//  ItemFactDTOs.swift
//  Pantopus
//
//  What a seller confirms about an item, and when it can be picked up or delivered
//  (`docs/product/deal-agent/07-items-contract.md`, sections 3 and 4). A suggestion is never a fact: only an answer the seller
//  tapped is sent. The hours say when somebody is at home, so they are never logged or counted.
//

import Foundation

/// An answer: yes or no, a whole number, or a size in inches.
public enum ItemFactValue: Codable, Sendable, Hashable {
    case choice(String)
    case count(Int)
    case size(ItemSize)

    public init(from decoder: any Decoder) throws {
        let box = try decoder.singleValueContainer()
        if let text = try? box.decode(String.self) {
            self = .choice(text)
        } else if let number = try? box.decode(Int.self) {
            self = .count(number)
        } else {
            self = try .size(box.decode(ItemSize.self))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var box = encoder.singleValueContainer()
        switch self {
        case let .choice(text): try box.encode(text)
        case let .count(number): try box.encode(number)
        case let .size(size): try box.encode(size)
        }
    }
}

/// Wide, deep and tall, in inches with one decimal at most.
public struct ItemSize: Codable, Sendable, Hashable {
    public var wide: Double
    public var deep: Double
    public var tall: Double

    private enum CodingKeys: String, CodingKey {
        case wide = "w"
        case deep = "d"
        case tall = "h"
    }
}

/// `GET /api/listings/item-facts`: what a seller of this category can confirm.
public struct ItemFactList: Decodable, Sendable, Hashable {
    public struct Kind: Decodable, Sendable, Hashable, Identifiable {
        public let kind: String
        public let label: String

        public var id: String {
            kind
        }
    }

    public struct Choice: Decodable, Sendable, Hashable {
        public let value: String
        /// "The legs come off".
        public let label: String
    }

    public struct Fact: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        /// `yes_no`, `count` or `size`; a later one isn't drawn.
        public let type: String
        public let label: String
        public let question: String
        public let choices: [Choice]?
        /// "Anyone who can see this listing will see that the legs come off.", by answer.
        public let willSee: [String: String]?
        public let min: Int?
        public let max: Int?
        public let unit: String?
        /// What the words or photos suggest. Shown under the question, never chosen.
        public let suggested: ItemFactValue?

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, type, label, question, choices, min, max, unit, suggested
            case willSee = "will_see"
        }
    }

    /// Empty for a category without a list: the section isn't there.
    public let kinds: [Kind]
    public let kind: String?
    /// The kind comes from the words; the seller hasn't chosen it.
    public let kindSuggested: Bool?
    public let facts: [Fact]
    /// Someone has to load it.
    public let needsLoading: Bool?
    public let note: String?

    private enum CodingKeys: String, CodingKey {
        case kinds, kind, facts, note
        case kindSuggested = "kind_suggested"
        case needsLoading = "needs_loading"
    }
}

/// One stretch of hours on some days, by the clock where the item is: the same shape as a helper's.
public typealias ItemHours = HelperTerms.Window

/// How an item changes hands, as the seller sets it. Never an address.
public struct ItemHandoff: Codable, Sendable, Hashable {
    public struct Pickup: Codable, Sendable, Hashable {
        public var windows: [ItemHours]
    }

    public struct Delivery: Codable, Sendable, Hashable {
        public var miles: Int
        public var priceCents: Int
        public var windows: [ItemHours]

        private enum CodingKeys: String, CodingKey {
            case miles, windows
            case priceCents = "price_cents"
        }
    }

    public var pickup: Pickup?
    public var delivery: Delivery?
    /// `buyer`, `seller`, or nil for not said.
    public var loading: String?

    private enum CodingKeys: String, CodingKey {
        case pickup, delivery, loading
    }

    /// All three are named, so that what was taken away goes too.
    public func encode(to encoder: any Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(pickup, forKey: .pickup)
        try box.encode(delivery, forKey: .delivery)
        try box.encode(loading, forKey: .loading)
    }
}

/// What a listing says about its item, for whoever reads it. Absent while `deal_items` is off: the page is today's then.
public struct ListingItemBlock: Decodable, Sendable, Hashable {
    public struct Fact: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        /// "Three seats", "84 × 36 × 33 in".
        public let text: String
        public let value: ItemFactValue?

        public var id: String {
            key
        }
    }

    public struct Missing: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let question: String
        /// `asked`, `answered`, `unsure` or nil: only this reader's own.
        public let asked: String?
        /// The answer only they were given.
        public let heard: String?

        public var id: String {
            key
        }
    }

    public struct Pickup: Decodable, Sendable, Hashable {
        /// "Pickup · Mon–Fri · 4–6 PM".
        public let line: String
        public let windows: [ItemHours]
    }

    public struct Delivery: Decodable, Sendable, Hashable {
        /// "Delivery within 10 miles · $15".
        public let line: String
        /// "Sat · 10–11 AM".
        public let when: String
        public let miles: Int
        public let priceCents: Int
        public let windows: [ItemHours]
        public let reachLine: String?

        private enum CodingKeys: String, CodingKey {
            case line, when, miles, windows
            case priceCents = "price_cents"
            case reachLine = "reach_line"
        }
    }

    public struct Handoff: Decodable, Sendable, Hashable {
        public let pickup: Pickup?
        public let delivery: Delivery?
        public let loading: String?
        public let loadingLine: String?
        /// Where the item is: its hours are by that clock.
        public let zone: String?

        private enum CodingKeys: String, CodingKey {
            case pickup, delivery, loading, zone
            case loadingLine = "loading_line"
        }

        /// As the seller set it, to be changed.
        public var editable: ItemHandoff {
            ItemHandoff(
                pickup: pickup.map { ItemHandoff.Pickup(windows: $0.windows) },
                delivery: delivery.map { ItemHandoff.Delivery(miles: $0.miles, priceCents: $0.priceCents, windows: $0.windows) },
                loading: loading
            )
        }
    }

    /// 0 for a private thing, which has none.
    public let factsVersion: Int
    public let kind: String?
    public let kindLabel: String?
    public let facts: [Fact]
    /// "Confirmed by the seller.", once under the list.
    public let factsNote: String?
    public let missing: [Missing]
    public let canAsk: Bool?
    public let handoff: Handoff?
    public let canOffer: Bool?
    /// For a private thing's owner: which offers a correction ends. Read before it is saved.
    public let endsLine: String?

    /// What it says now, by the key a later change is named with.
    public var said: [String: String] {
        var said = Dictionary(facts.map { ($0.key, $0.text) }, uniquingKeysWith: { first, _ in first })
        let ways = [handoff?.pickup?.line, handoff?.delivery.map { "\($0.line), \($0.when)" }].compactMap(\.self)
        if !ways.isEmpty { said["handoff"] = ways.joined(separator: "; ") }
        return said
    }

    private enum CodingKeys: String, CodingKey {
        case kind, facts, missing, handoff
        case factsVersion = "facts_version"
        case kindLabel = "kind_label"
        case factsNote = "facts_note"
        case canAsk = "can_ask"
        case canOffer = "can_offer"
        case endsLine = "ends_line"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        factsVersion = try box.decodeIfPresent(Int.self, forKey: .factsVersion) ?? 0
        kind = try box.decodeIfPresent(String.self, forKey: .kind)
        kindLabel = try box.decodeIfPresent(String.self, forKey: .kindLabel)
        facts = try box.decodeIfPresent([Fact].self, forKey: .facts) ?? []
        factsNote = try box.decodeIfPresent(String.self, forKey: .factsNote)
        missing = try box.decodeIfPresent([Missing].self, forKey: .missing) ?? []
        canAsk = try box.decodeIfPresent(Bool.self, forKey: .canAsk)
        handoff = try box.decodeIfPresent(Handoff.self, forKey: .handoff)
        canOffer = try box.decodeIfPresent(Bool.self, forKey: .canOffer)
        endsLine = try box.decodeIfPresent(String.self, forKey: .endsLine)
    }
}

/// `PUT /api/listings/:id/item`: only what changed, over the version it was changed on.
public struct ItemChangesBody: Encodable, Sendable, Hashable {
    /// The hours as they are now; nil inside says nothing about them any more.
    public enum Handoff: Sendable, Hashable {
        case same
        case now(ItemHandoff?)
    }

    public var item: ItemFactsBody?
    public var handoff: Handoff
    public var factsVersion: Int

    private enum CodingKeys: String, CodingKey {
        case handoff
        case factsVersion = "facts_version"
    }

    public func encode(to encoder: any Encoder) throws {
        try item?.encode(to: encoder)
        var box = encoder.container(keyedBy: CodingKeys.self)
        if case let .now(handoff) = handoff { try box.encode(handoff, forKey: .handoff) }
        try box.encode(factsVersion, forKey: .factsVersion)
    }
}

/// What goes into `POST` and `PATCH /api/listings`, and alone into `PUT /api/listings/:id/item`. A fact that isn't named stays as it
/// was; one that is nil is taken back.
public struct ItemFactsBody: Encodable, Sendable, Hashable {
    public var kind: String?
    public var facts: [String: ItemFactValue?]

    private enum CodingKeys: String, CodingKey {
        case kind, facts
    }

    private struct Key: CodingKey {
        let stringValue: String
        let intValue: Int? = nil

        init(stringValue: String) {
            self.stringValue = stringValue
        }

        init?(intValue _: Int) {
            nil
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encodeIfPresent(kind, forKey: .kind)
        var inner = box.nestedContainer(keyedBy: Key.self, forKey: .facts)
        for (key, value) in facts {
            let key = Key(stringValue: key)
            if let value { try inner.encode(value, forKey: key) } else { try inner.encodeNil(forKey: key) }
        }
    }
}
