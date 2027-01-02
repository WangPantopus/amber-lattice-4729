//
//  DealTermsDTOs.swift
//  Pantopus
//
//  A person's own terms for one task or one search (`docs/product/deal-agent/02-pilot-contract.md`, sections 8 and 9, and
//  `05-negotiation-contract.md`, section 7). A limit, an aim, a minimum rate and the travel numbers go only to the server,
//  and come back only to their owner: they are never logged, counted or sent anywhere else.
//

import Foundation

/// How much Pantopus does for someone (`docs/product/deal-agent/05-negotiation-contract.md`, section 7).
public enum DealLevel: String, Codable, Sendable, Hashable {
    /// It compares, or finds. The person writes and sends everything.
    case assist
    /// It makes offers for discussion inside the instruction. The person hires, or sends the bid.
    case negotiate
    /// It also says one yes by itself, inside the rules. As terms it is one of the other two with `auto` beside it.
    case handle
}

/// One of the ways to be helped.
public struct DealLevelDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let title: String
    public let line: String
    /// One that isn't is only there with its reason, in gray.
    public let offered: Bool
    public let why: String?
    /// Under the chosen one: "I also negotiate, starting at $45 an hour."
    public let also: String?
    public let chosen: Bool?
    /// What has to be allowed on a page of its own after this sheet.
    public let then: Then?
    /// Why it isn't offered, with the way to it: a home or an identity that isn't verified yet.
    public let blocked: NeedsVerified?

    public struct Then: Decodable, Sendable, Hashable {
        /// `hold_permission`.
        public let kind: String
        public let line: String
    }

    /// "Reserve one match for me", and one hold on a card.
    public var asksForHold: Bool {
        then?.kind == "hold_permission"
    }
}

/// What Pantopus may ask the other person about.
public enum DealQuestion: String, Codable, Sendable, CaseIterable, Hashable {
    case scope, supplies, time, duration

    var label: String {
        switch self {
        case .scope: "What\u{2019}s included"
        case .supplies: "Supplies"
        case .time: "The time"
        case .duration: "How long it takes"
        }
    }
}

/// What some more is worth to a poster, or what they can bring themself.
public struct DealTrade: Codable, Sendable, Hashable {
    /// `include` or `supply`.
    public let kind: String
    public let key: String
    public let upToCents: Int?

    private enum CodingKeys: String, CodingKey {
        case kind, key
        case upToCents = "up_to_cents"
    }
}

/// The terms this app has no row for, as the server gave them: they go back with an edit, so what was set up on another
/// device isn't lost here.
public struct DealTermsRest: Sendable, Hashable {
    private struct Key: CodingKey {
        let stringValue: String
        let intValue: Int? = nil

        init(_ name: String) {
            stringValue = name
        }

        init?(stringValue: String) {
            self.stringValue = stringValue
        }

        init?(intValue _: Int) {
            nil
        }
    }

    private var fields: [String: JSONValue] = [:]

    init() {}

    init(from decoder: any Decoder, without known: [String]) throws {
        fields = try [String: JSONValue](from: decoder).filter { !known.contains($0.key) }
    }

    func value(_ name: String) -> JSONValue? {
        fields[name]
    }

    mutating func put(_ value: JSONValue?, _ name: String) {
        fields[name] = value
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: Key.self)
        for (name, value) in fields {
            try container.encode(value, forKey: Key(name))
        }
    }
}

/// "Let Pantopus handle it" for a poster. Kept with a draft on this phone; a draft starts nothing.
public struct PosterTerms: Codable, Sendable, Hashable {
    public var level: String
    public var limitCents: Int?
    /// The rows that have to be included; nil is all of the task's.
    public var must: [String]?
    /// Everything the task asks for is a must, also what is added to it later.
    public var mustAll: Bool?
    /// Nil until someone picks a time: the server's own then applies.
    public var until: String?
    public var priority: DealPriority
    /// "Negotiate for me": the first offer, the last one, what more is worth, and what may be asked.
    public var targetCents: Int?
    public var lastCents: Int?
    public var trades: [DealTrade]?
    public var questions: [String]?
    /// The clock at the task, as the server says it.
    public private(set) var zone: String?
    var rest = DealTermsRest()

    public init(limitCents: Int? = nil, must: [String]? = nil, until: String? = nil, priority: DealPriority = .bestValue) {
        level = "assist"
        self.limitCents = limitCents
        self.must = must
        self.until = until
        self.priority = priority
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case level, must, until, priority, zone, trades, questions, auto
        case limitCents = "limit_cents"
        case mustAll = "must_all"
        case targetCents = "target_cents"
        case lastCents = "last_cents"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        level = try container.decodeIfPresent(String.self, forKey: .level) ?? "assist"
        limitCents = try container.decodeIfPresent(Int.self, forKey: .limitCents)
        must = try container.decodeIfPresent([String].self, forKey: .must)
        mustAll = try container.decodeIfPresent(Bool.self, forKey: .mustAll)
        until = try container.decodeIfPresent(String.self, forKey: .until)
        priority = (try? container.decodeIfPresent(DealPriority.self, forKey: .priority)) ?? .bestValue
        targetCents = try container.decodeIfPresent(Int.self, forKey: .targetCents)
        lastCents = try container.decodeIfPresent(Int.self, forKey: .lastCents)
        trades = try container.decodeIfPresent([DealTrade].self, forKey: .trades)
        questions = try container.decodeIfPresent([String].self, forKey: .questions)
        zone = try container.decodeIfPresent(String.self, forKey: .zone)
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
        // What runs is told as one of the first two levels, with the permission to reserve one helper beside it; it is the third.
        if let auto = try container.decodeIfPresent(JSONValue.self, forKey: .auto), auto != .null { level = DealLevel.handle.rawValue }
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(level, forKey: .level)
        try container.encodeIfPresent(targetCents, forKey: .targetCents)
        try container.encodeIfPresent(lastCents, forKey: .lastCents)
        try container.encodeIfPresent(trades, forKey: .trades)
        try container.encodeIfPresent(questions, forKey: .questions)
        try container.encodeIfPresent(limitCents, forKey: .limitCents)
        try container.encodeIfPresent(must, forKey: .must)
        try container.encodeIfPresent(mustAll, forKey: .mustAll)
        try container.encodeIfPresent(until, forKey: .until)
        try container.encode(priority, forKey: .priority)
    }
}

/// "Find work for me" for a helper: when, where, and what it has to pay.
public struct HelperTerms: Codable, Sendable, Hashable {
    /// Hours on some days of the week, by the clock at their home.
    public struct Window: Codable, Sendable, Hashable {
        /// 1 is Monday, 7 is Sunday.
        public var days: [Int]
        /// "09:00".
        public var from: String
        public var to: String
    }

    public var categories: [String]
    public var radiusMiles: Int
    public var windows: [Window]
    public var minNetCentsPerHour: Int?
    public var tripMinutes: Int
    public var centsPerMile: Int
    public var bufferMinutes: Int
    public var until: String?
    /// The clock at their home, as the server says it.
    public private(set) var zone: String?
    public var level: String?
    /// "Negotiate for me": the first offer and the last one, after the fee, travel and costs.
    public var targetCentsPerHour: Int?
    public var lastCentsPerHour: Int?
    /// What they do and bring. Pantopus never promises anything else.
    public var covers: [String]
    /// Setting up and disposal, on top of the trip.
    public var otherMinutes: Int
    /// Whether it begins discussions itself, and how many in a day.
    public var startsTalks: Bool
    public var perDay: Int
    /// "Handle everything": how many jobs it may say yes to. What runs is told as one of the first two levels with this beside it;
    /// here it is the third.
    public var auto: Automatic?
    var rest = DealTermsRest()
    /// Nothing was said yet: only what `rest` has is sent, and the server fills in the rest, from what is remembered too.
    var isBlank = false

    public struct Automatic: Codable, Sendable, Hashable {
        public var mostJobs: Int

        private enum CodingKeys: String, CodingKey {
            case mostJobs = "most_jobs"
        }
    }

    /// What a sheet begins with.
    static var blank: HelperTerms {
        var terms = HelperTerms()
        terms.isBlank = true
        return terms
    }

    public init() {
        categories = []
        radiusMiles = 8
        windows = [Window(days: [6, 7], from: "09:00", to: "17:00")]
        minNetCentsPerHour = nil
        tripMinutes = 30
        centsPerMile = 0
        bufferMinutes = 30
        until = nil
        covers = []
        otherMinutes = 0
        startsTalks = true
        perDay = 3
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case categories, windows, until, zone, level, covers, auto
        case targetCentsPerHour = "target_cents_per_hour"
        case lastCentsPerHour = "last_cents_per_hour"
        case otherMinutes = "other_minutes"
        case startsTalks = "start_talks"
        case perDay = "per_day"
        case radiusMiles = "radius_miles"
        case minNetCentsPerHour = "min_net_cents_per_hour"
        case tripMinutes = "trip_minutes"
        case centsPerMile = "cents_per_mile"
        case bufferMinutes = "buffer_minutes"
    }

    public init(from decoder: any Decoder) throws {
        let first = HelperTerms()
        let container = try decoder.container(keyedBy: CodingKeys.self)
        categories = try container.decodeIfPresent([String].self, forKey: .categories) ?? []
        radiusMiles = try container.decodeIfPresent(Int.self, forKey: .radiusMiles) ?? first.radiusMiles
        windows = try container.decodeIfPresent([Window].self, forKey: .windows) ?? first.windows
        minNetCentsPerHour = try container.decodeIfPresent(Int.self, forKey: .minNetCentsPerHour)
        tripMinutes = try container.decodeIfPresent(Int.self, forKey: .tripMinutes) ?? first.tripMinutes
        centsPerMile = try container.decodeIfPresent(Int.self, forKey: .centsPerMile) ?? first.centsPerMile
        bufferMinutes = try container.decodeIfPresent(Int.self, forKey: .bufferMinutes) ?? first.bufferMinutes
        until = try container.decodeIfPresent(String.self, forKey: .until)
        zone = try container.decodeIfPresent(String.self, forKey: .zone)
        level = try container.decodeIfPresent(String.self, forKey: .level)
        targetCentsPerHour = try container.decodeIfPresent(Int.self, forKey: .targetCentsPerHour)
        lastCentsPerHour = try container.decodeIfPresent(Int.self, forKey: .lastCentsPerHour)
        covers = try container.decodeIfPresent([String].self, forKey: .covers) ?? []
        otherMinutes = try container.decodeIfPresent(Int.self, forKey: .otherMinutes) ?? first.otherMinutes
        startsTalks = try container.decodeIfPresent(Bool.self, forKey: .startsTalks) ?? first.startsTalks
        perDay = try container.decodeIfPresent(Int.self, forKey: .perDay) ?? first.perDay
        auto = try container.decodeIfPresent(Automatic.self, forKey: .auto)
        if auto != nil { level = DealLevel.handle.rawValue }
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        if isBlank { return }
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(level, forKey: .level)
        try container.encodeIfPresent(targetCentsPerHour, forKey: .targetCentsPerHour)
        try container.encodeIfPresent(lastCentsPerHour, forKey: .lastCentsPerHour)
        try container.encode(covers, forKey: .covers)
        try container.encode(otherMinutes, forKey: .otherMinutes)
        try container.encode(startsTalks, forKey: .startsTalks)
        try container.encode(perDay, forKey: .perDay)
        try container.encodeIfPresent(auto, forKey: .auto)
        try container.encode(categories, forKey: .categories)
        try container.encode(radiusMiles, forKey: .radiusMiles)
        try container.encode(windows, forKey: .windows)
        try container.encodeIfPresent(minNetCentsPerHour, forKey: .minNetCentsPerHour)
        try container.encode(tripMinutes, forKey: .tripMinutes)
        try container.encode(centsPerMile, forKey: .centsPerMile)
        try container.encode(bufferMinutes, forKey: .bufferMinutes)
        try container.encodeIfPresent(until, forKey: .until)
    }
}
