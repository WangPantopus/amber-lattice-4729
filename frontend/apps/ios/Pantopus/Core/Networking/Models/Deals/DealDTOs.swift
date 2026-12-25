//
//  DealDTOs.swift
//  Pantopus
//
//  A person's own instructions to Pantopus for one task or one search (`docs/product/deal-agent/02-pilot-contract.md`,
//  sections 8 to 11). A limit, a minimum rate and the travel numbers are only ever in the answer to their owner: they are
//  never logged, counted or sent anywhere else.
//

import Foundation

public enum DealPriority: String, Codable, Sendable, CaseIterable, Hashable {
    case bestValue = "best_value"
    case lowestCost = "lowest_cost"
    case soonest

    var label: String {
        switch self {
        case .bestValue: "Best value"
        case .lowestCost: "Lowest cost"
        case .soonest: "Soonest"
        }
    }
}

/// How much Pantopus does for someone (`docs/product/deal-agent/05-negotiation-contract.md`, section 7).
public enum DealLevel: String, Codable, Sendable, Hashable {
    /// It compares, or finds. The person writes and sends everything.
    case assist
    /// It makes offers for discussion inside the instruction. The person hires, or sends the bid.
    case negotiate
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
        case level, must, until, priority, zone, trades, questions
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
    var rest = DealTermsRest()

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
        case categories, windows, until, zone, level, covers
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
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(level, forKey: .level)
        try container.encodeIfPresent(targetCentsPerHour, forKey: .targetCentsPerHour)
        try container.encodeIfPresent(lastCentsPerHour, forKey: .lastCentsPerHour)
        try container.encode(covers, forKey: .covers)
        try container.encode(otherMinutes, forKey: .otherMinutes)
        try container.encode(startsTalks, forKey: .startsTalks)
        try container.encode(perDay, forKey: .perDay)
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

/// The task in the composer, as far as it says what instructions for it would mean.
public struct DealTaskDraft: Encodable, Sendable, Equatable {
    public struct Point: Encodable, Sendable, Equatable {
        let latitude: Double
        let longitude: Double
    }

    let title: String?
    let category: String
    let requirements: [GigRequirementChoice]?
    let estimatedDuration: Double?
    let scheduleType: String?
    let scheduledStart: String?
    let timeWindowEnd: String?
    let engagementMode: String?
    let payType: String?
    let price: Double?
    let location: Point?

    private enum CodingKeys: String, CodingKey {
        case title, category, requirements, price, location
        case estimatedDuration = "estimated_duration"
        case scheduleType = "schedule_type"
        case scheduledStart = "scheduled_start"
        case timeWindowEnd = "time_window_end"
        case engagementMode = "engagement_mode"
        case payType = "pay_type"
    }
}

/// `POST /api/ai/deals/preview`. It writes no permission.
public struct DealPreviewBody<Terms: Encodable & Sendable>: Encodable, Sendable {
    public struct Subject: Encodable, Sendable {
        private let type: String
        private let id: String?
        private let draft: DealTaskDraft?

        public init(type: String, id: String) {
            self.type = type
            self.id = id
            draft = nil
        }

        /// A task that isn't posted: nothing of it is stored, and nothing can be turned on.
        public init(draft: DealTaskDraft) {
            type = "draft"
            id = nil
            self.draft = draft
        }

        private enum CodingKeys: String, CodingKey {
            case type, id
        }

        public func encode(to encoder: any Encoder) throws {
            try draft?.encode(to: encoder)
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(type, forKey: .type)
            try container.encodeIfPresent(id, forKey: .id)
        }
    }

    public let role: String
    public let subject: Subject?
    public let terms: Terms
    public let deviceTimeZone: String
    /// The one being changed, as it was read.
    public let ruleId: String?
    public let revision: Int?

    private enum CodingKeys: String, CodingKey {
        case role, subject, terms, revision
        case deviceTimeZone = "device_time_zone"
        case ruleId = "rule_id"
    }
}

/// One of the ways to be helped.
public struct DealLevelDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let title: String
    public let line: String
    /// One that isn't is only there with its reason, in gray.
    public let offered: Bool
    public let why: String?
}

/// What such work usually costs: a line to read. It fills nothing by itself.
public struct DealTypicalDTO: Decodable, Sendable, Hashable {
    public let line: String
}

/// What a helper can say they do and bring, for one kind of work.
public struct DealCoversDTO: Decodable, Sendable, Hashable, Identifiable {
    public let category: String
    public let items: [DealCover]

    public var id: String {
        category
    }
}

/// Something a helper can say they do or bring.
public struct DealCover: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String

    public var id: String {
        key
    }
}

/// The terms as the server understood them, and what confirming would allow.
public struct DealPreviewResponse<Terms: Decodable & Sendable & Hashable>: Decodable, Sendable, Hashable {
    public var needsAdultAnswer: Bool {
        problems?.contains { $0.code == "ADULT_CONFIRM_NEEDED" } == true
    }

    /// Something to change first, and which row it is about.
    public struct Problem: Decodable, Sendable, Hashable {
        public let field: String?
        public let line: String
        /// `ADULT_CONFIRM_NEEDED`: the app asks once, and reads the terms back again.
        public let code: String?
    }

    /// Names what was read: only this is sent to turn it on. Nil while there is a problem.
    public let cardId: String?
    public let ruleId: String?
    public let revision: Int?
    public let title: String?
    public let terms: Terms
    public let summary: [DealRowDTO]
    public let allowed: [String]?
    public let never: [String]?
    public let othersSee: String?
    public let endsLine: String?
    public let problems: [Problem]?
    public let levels: [DealLevelDTO]?
    public let typical: DealTypicalDTO?
    public let coversOptions: [DealCoversDTO]?

    private enum CodingKeys: String, CodingKey {
        case revision, title, terms, summary, allowed, never, problems, levels, typical
        case coversOptions = "covers_options"
        case cardId = "card_id"
        case ruleId = "rule_id"
        case othersSee = "others_see"
        case endsLine = "ends_line"
    }
}

/// `POST /api/ai/rules` with what was read.
public struct DealConfirmBody: Encodable, Sendable {
    public let cardId: String

    private enum CodingKeys: String, CodingKey {
        case cardId = "card_id"
    }
}

public struct DealRuleResponse: Decodable, Sendable, Hashable {
    public struct Rule: Decodable, Sendable, Hashable {
        public let id: String
        public let revision: Int?
        public let enabled: Bool?
        public let state: String?
    }

    public let rule: Rule
}

/// `GET /api/ai/deals/:id`: a deal's own page (section 10).
public struct DealPageResponse: Decodable, Sendable, Hashable {
    /// A job that fits the search, or one to ask about first.
    public struct Match: Decodable, Sendable, Hashable, Identifiable {
        public let gigId: String
        public let title: String
        public let whenLine: String?
        public let priceLine: String?
        public let payLine: String?
        public let placeLine: String?
        /// `yes` or `ask`.
        public let fit: String?
        public let why: String?

        public var id: String {
            gigId
        }

        /// Its length isn't said, so it isn't counted as a match.
        public var asksFirst: Bool {
            fit != "yes"
        }

        private enum CodingKeys: String, CodingKey {
            case title, fit, why
            case gigId = "gig_id"
            case whenLine = "when_line"
            case priceLine = "price_line"
            case payLine = "pay_line"
            case placeLine = "place_line"
        }
    }

    public struct Nothing: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        /// "Change search", "Stop".
        public let actions: [String]?
        /// `ADULT_CONFIRM_NEEDED`, as on a problem.
        public let code: String?
    }

    public struct Time: Decodable, Sendable, Hashable {
        public let day: String
        public let line: String?
    }

    /// What Pantopus would have sent for a poster it only compares for. It sent nothing.
    public struct WouldOffer: Decodable, Sendable, Hashable, Identifiable {
        public let bidId: String
        public let name: String
        public let line: String
        /// What the sheet for an offer starts with; nil for a question.
        public let form: GigTalkForm?
        public let about: [String]?

        public var id: String {
            bidId
        }

        private enum CodingKeys: String, CodingKey {
            case name, line, form, about
            case bidId = "bid_id"
        }
    }

    /// What the sheet opens with, by whose deal it is.
    public enum Terms: Sendable, Hashable {
        case poster(PosterTerms)
        case helper(HelperTerms)
    }

    public let id: String
    public let role: String
    /// `on`, `paused` or `over`.
    public let state: String?
    public let revision: Int
    public let title: String
    /// "SEARCH IN PROGRESS".
    public let statusLine: String?
    public let sentence: String?
    public let line: String?
    public let rows: [DealRowDTO]
    public let summary: [DealRowDTO]
    public let promise: String?
    public let matches: [Match]
    public let matchesLine: String?
    /// "I'll keep looking until Fri, Jan 8. You choose which bids to send."
    public let matchesNote: String?
    public let none: Nothing?
    public let terms: Terms?
    public let controls: [AITakenCareRowDTO.Control]
    public let history: [Time]
    /// The bids a poster's deal compares.
    public let link: String?
    /// The task a poster's deal is about.
    public let gigId: String?
    /// The discussions it speaks in, newest first.
    public let talks: [GigTalkItem]
    public let wouldOffer: [WouldOffer]

    public var isHelpers: Bool {
        role == "helper"
    }

    /// Later versions have more ("buyer", "seller"). One this app doesn't know is shown, paused and stopped here, and never
    /// read back or changed as if it were one of these two.
    public var isKnown: Bool {
        isHelpers || role == "poster"
    }

    /// How much Pantopus does here; nil for a level of a later version, which is read here and not changed.
    public var level: DealLevel? {
        switch terms {
        case let .poster(terms): DealLevel(rawValue: terms.level)
        case let .helper(terms): DealLevel(rawValue: terms.level ?? DealLevel.assist.rawValue)
        default: nil
        }
    }

    public var isEditable: Bool {
        level != nil
    }

    private static let always: [AITakenCareRowDTO.Control.Kind] = [.dealPause, .dealEnd, .deleteRule]

    private enum CodingKeys: String, CodingKey {
        case id, role, state, revision, title, sentence, line, rows, summary, promise, matches, none, terms, controls, history, link, talks
        case wouldOffer = "would_offer"
        case statusLine = "status_line"
        case matchesLine = "matches_line"
        case matchesNote = "matches_note"
    }

    private enum TermsKeys: String, CodingKey {
        case gigId = "gig_id"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        role = try container.decode(String.self, forKey: .role)
        state = try container.decodeIfPresent(String.self, forKey: .state)
        revision = try container.decodeIfPresent(Int.self, forKey: .revision) ?? 1
        title = try container.decode(String.self, forKey: .title)
        statusLine = try container.decodeIfPresent(String.self, forKey: .statusLine)
        sentence = try container.decodeIfPresent(String.self, forKey: .sentence)
        line = try container.decodeIfPresent(String.self, forKey: .line)
        rows = try container.decodeIfPresent([DealRowDTO].self, forKey: .rows) ?? []
        summary = try container.decodeIfPresent([DealRowDTO].self, forKey: .summary) ?? []
        promise = try container.decodeIfPresent(String.self, forKey: .promise)
        // What fits a goal of another kind isn't a job: it would be read wrongly, or not at all, and take the page with it.
        let isKnown = role == "helper" || role == "poster"
        matches = isKnown ? try container.decodeIfPresent([Match].self, forKey: .matches) ?? [] : []
        matchesLine = try container.decodeIfPresent(String.self, forKey: .matchesLine)
        matchesNote = try container.decodeIfPresent(String.self, forKey: .matchesNote)
        none = isKnown ? try container.decodeIfPresent(Nothing.self, forKey: .none) : nil
        let given = try container.decodeIfPresent([AITakenCareRowDTO.Control].self, forKey: .controls) ?? []
        controls = isKnown ? given : given.filter { control in control.known.map(Self.always.contains) == true }
        history = try container.decodeIfPresent([Time].self, forKey: .history) ?? []
        link = try container.decodeIfPresent(String.self, forKey: .link)
        talks = isKnown ? try container.decodeIfPresent([GigTalkItem].self, forKey: .talks) ?? [] : []
        wouldOffer = isKnown ? try container.decodeIfPresent([WouldOffer].self, forKey: .wouldOffer) ?? [] : []
        gigId = try? container.nestedContainer(keyedBy: TermsKeys.self, forKey: .terms).decodeIfPresent(String.self, forKey: .gigId)
        terms = switch role {
        case "helper": try container.decodeIfPresent(HelperTerms.self, forKey: .terms).map(Terms.helper)
        case "poster": try container.decodeIfPresent(PosterTerms.self, forKey: .terms).map(Terms.poster)
        default: nil
        }
    }
}

/// `GET /api/ai/taken-care-of/pause-preview`: what Pause all stops, and what it doesn't.
public struct PausePreviewResponse: Decodable, Sendable, Hashable {
    public struct Card: Decodable, Sendable, Hashable {
        /// `plain`; `warn` and `good` come with later phases.
        public let tone: String?
        public let title: String
        public let line: String?
        public let link: String?
    }

    public let title: String
    public let cards: [Card]
    public let note: String?
    public let yes: String
    public let no: String
}
