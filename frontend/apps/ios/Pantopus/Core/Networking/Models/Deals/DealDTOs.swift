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

    public init(limitCents: Int? = nil, must: [String]? = nil, until: String? = nil, priority: DealPriority = .bestValue) {
        level = "assist"
        self.limitCents = limitCents
        self.must = must
        self.until = until
        self.priority = priority
    }

    private enum CodingKeys: String, CodingKey {
        case level, must, until, priority
        case limitCents = "limit_cents"
        case mustAll = "must_all"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        level = try container.decodeIfPresent(String.self, forKey: .level) ?? "assist"
        limitCents = try container.decodeIfPresent(Int.self, forKey: .limitCents)
        must = try container.decodeIfPresent([String].self, forKey: .must)
        mustAll = try container.decodeIfPresent(Bool.self, forKey: .mustAll)
        until = try container.decodeIfPresent(String.self, forKey: .until)
        priority = (try? container.decodeIfPresent(DealPriority.self, forKey: .priority)) ?? .bestValue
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
    /// The clock at their home. The server's to say: it isn't sent back.
    public private(set) var zone: String?

    private enum ServerKeys: String, CodingKey {
        case zone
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
    }

    private enum CodingKeys: String, CodingKey {
        case categories, windows, until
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
        zone = try decoder.container(keyedBy: ServerKeys.self).decodeIfPresent(String.self, forKey: .zone)
    }
}

/// `POST /api/ai/deals/preview`. It writes no permission.
public struct DealPreviewBody<Terms: Encodable & Sendable>: Encodable, Sendable {
    public struct Subject: Encodable, Sendable {
        public let type: String
        public let id: String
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

    private enum CodingKeys: String, CodingKey {
        case revision, title, terms, summary, allowed, never, problems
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

    public var isHelpers: Bool {
        role == "helper"
    }

    private enum CodingKeys: String, CodingKey {
        case id, role, state, revision, title, sentence, line, rows, summary, promise, matches, none, terms, controls, history, link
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
        matches = try container.decodeIfPresent([Match].self, forKey: .matches) ?? []
        matchesLine = try container.decodeIfPresent(String.self, forKey: .matchesLine)
        matchesNote = try container.decodeIfPresent(String.self, forKey: .matchesNote)
        none = try container.decodeIfPresent(Nothing.self, forKey: .none)
        controls = try container.decodeIfPresent([AITakenCareRowDTO.Control].self, forKey: .controls) ?? []
        history = try container.decodeIfPresent([Time].self, forKey: .history) ?? []
        link = try container.decodeIfPresent(String.self, forKey: .link)
        gigId = try? container.nestedContainer(keyedBy: TermsKeys.self, forKey: .terms).decodeIfPresent(String.self, forKey: .gigId)
        if role == "helper" {
            terms = try container.decodeIfPresent(HelperTerms.self, forKey: .terms).map(Terms.helper)
        } else {
            terms = try container.decodeIfPresent(PosterTerms.self, forKey: .terms).map(Terms.poster)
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
