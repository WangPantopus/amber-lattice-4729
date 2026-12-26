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
        private var listing: ItemListingDraft?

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

        /// A listing that isn't posted, as its form has it: the same.
        public init(listing: ItemListingDraft) {
            type = "listing_draft"
            id = nil
            draft = nil
            self.listing = listing
        }

        private enum CodingKeys: String, CodingKey {
            case type, id
        }

        public func encode(to encoder: any Encoder) throws {
            try draft?.encode(to: encoder)
            try listing?.encode(to: encoder)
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
    /// The names of the terms that a request in words filled in. Never the words.
    public var said: [String]?
    /// "Our home's" or "Just mine", once it was tapped. Left out it stays as it is.
    public var shareHome: Bool?
    /// "Repeat this": its clock and its caps.
    public var repeats: RepeatTerms?

    private enum CodingKeys: String, CodingKey {
        case role, subject, terms, revision, said
        case repeats = "repeat"
        case shareHome = "share_home"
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
    /// Under the chosen one: "I also negotiate, starting at $45 an hour."
    public let also: String?
    public let chosen: Bool?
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
    /// Where a value could come from; nil for one the sheet has to ask.
    public func suggestion(_ field: String) -> DealSuggestion? {
        guard let found = suggested?[field] else { return nil }
        return found
    }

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
    /// For a seller: what each strategy means, what the minimum means as a price, and one automatic yes.
    public let strategies: [ItemStrategy]?
    public let grossCents: Int?
    public let automatic: ItemAutomatic?
    /// Three check marks: what they get. They change with the level.
    public let get: [String]?
    /// "Starts at $70 · asks about four things"; nil where this level has nothing to adjust.
    public let adjustLine: String?
    /// That private matches are part of it, and what becomes of the heads-up it began from.
    public let privateLine: String?
    public let linkedLine: String?
    /// By the term's name; nil for one the sheet has to ask.
    public let suggested: [String: DealSuggestion?]?
    /// Whose search it is. Without it, nothing is said about the home.
    public let household: DealHousehold?
    /// For a seller: what is left of each amount.
    public let sums: SellerSums?
    /// What a remembered preference filled in or decides here, and one that could be remembered (contract 10, section 6).
    public let uses: [LearningUse]?
    public let suggestion: LearningSuggestion?

    private enum CodingKeys: String, CodingKey {
        case revision, title, terms, summary, allowed, never, problems, levels, typical, strategies, automatic, get, suggested
        case household, sums, uses, suggestion
        case adjustLine = "adjust_line"
        case privateLine = "private_line"
        case linkedLine = "linked_line"
        case grossCents = "gross_cents"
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
        /// How it stands after "Our home's": false when it couldn't be shared.
        public let homeShared: Bool?

        private enum CodingKeys: String, CodingKey {
            case id, revision, enabled, state
            case homeShared = "home_shared"
        }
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
        /// When it was, exactly.
        public let at: String?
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

    /// A job Pantopus said yes to for a helper, as it stands now.
    public struct Yes: Decodable, Sendable, Hashable, Identifiable {
        public let gigId: String
        public let bidId: String
        public let title: String
        /// "$60 · Saturday, January 2, 9–10 AM".
        public let line: String
        /// `waiting`, `asked` or `booked`.
        public let state: String
        /// "They pick by Sat at 11 AM. Nothing is booked yet."
        public let stateLine: String
        public let badge: DealBadge?

        public var id: String {
            bidId
        }

        private enum CodingKeys: String, CodingKey {
            case title, line, state, badge
            case gigId = "gig_id"
            case bidId = "bid_id"
            case stateLine = "state_line"
        }
    }

    /// What the sheet opens with, by whose deal it is.
    public enum Terms: Sendable, Hashable {
        case poster(PosterTerms)
        case helper(HelperTerms)
        case buyer(BuyerTerms)
        case seller(SellerTerms)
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
    /// A helper's, newest first.
    public let yeses: [Yes]
    /// What a buyer's or a seller's has beside all this.
    public let item: ItemGoalPage?
    /// What it did so far, from what is on record.
    public let progress: DealProgress?
    /// Whose search it is, for its owner.
    public let household: DealHousehold?
    /// It starts again by itself: its clock, and what runs now.
    public let repeats: RepeatPage?
    /// It is one of several that something repeating started.
    public let part: RepeatPart?
    /// A weekend plan's jobs, booked and suggested.
    public let schedule: WeekendSchedule?

    public var isHelpers: Bool {
        role == "helper"
    }

    public var isBuyers: Bool {
        role == "buyer"
    }

    public var isSellers: Bool {
        role == "seller"
    }

    /// Later versions may have more. One this app doesn't know is shown, paused and stopped here, and never read back or changed
    /// as if it were one of these.
    public var isKnown: Bool {
        Self.known.contains(role)
    }

    private static let known = ["helper", "poster", "buyer", "seller"]

    /// How much Pantopus does here; nil for a level of a later version, which is read here and not changed.
    public var level: DealLevel? {
        switch terms {
        case let .poster(terms): DealLevel(rawValue: terms.level)
        case let .helper(terms): DealLevel(rawValue: terms.level ?? DealLevel.assist.rawValue)
        case let .buyer(terms): DealLevel(rawValue: terms.level)
        case let .seller(terms): DealLevel(rawValue: terms.level)
        default: nil
        }
    }

    public var isEditable: Bool {
        level != nil
    }

    private static let always: [AITakenCareRowDTO.Control.Kind] = [.dealPause, .dealEnd, .deleteRule]

    private enum CodingKeys: String, CodingKey {
        case id, role, state, revision, title, sentence, line, rows, summary, promise, matches, none, terms, controls, history, link, talks
        case progress, household, yeses, repeats, schedule
        case part = "repeat"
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
        let isKnown = Self.known.contains(role)
        let isWork = role == "helper" || role == "poster"
        // Something that repeats finds nothing itself: what it started has pages of its own.
        let isRepeating = (try? container.decodeIfPresent(Bool.self, forKey: .repeats)) == true
        repeats = isRepeating ? try RepeatPage(from: decoder) : nil
        part = try? container.decodeIfPresent(RepeatPart.self, forKey: .part)
        schedule = role == "helper" ? try container.decodeIfPresent(WeekendSchedule.self, forKey: .schedule) : nil
        item = isKnown && !isWork && !isRepeating ? try ItemGoalPage(from: decoder) : nil
        matches = isWork ? try container.decodeIfPresent([Match].self, forKey: .matches) ?? [] : []
        matchesLine = try container.decodeIfPresent(String.self, forKey: .matchesLine)
        matchesNote = try container.decodeIfPresent(String.self, forKey: .matchesNote)
        none = isKnown ? try container.decodeIfPresent(Nothing.self, forKey: .none) : nil
        let given = try container.decodeIfPresent([AITakenCareRowDTO.Control].self, forKey: .controls) ?? []
        controls = isKnown ? given : given.filter { control in control.known.map(Self.always.contains) == true }
        history = try container.decodeIfPresent([Time].self, forKey: .history) ?? []
        link = try container.decodeIfPresent(String.self, forKey: .link)
        talks = isWork ? try container.decodeIfPresent([GigTalkItem].self, forKey: .talks) ?? [] : []
        wouldOffer = isWork ? try container.decodeIfPresent([WouldOffer].self, forKey: .wouldOffer) ?? [] : []
        yeses = isWork ? try container.decodeIfPresent([Yes].self, forKey: .yeses) ?? [] : []
        progress = try container.decodeIfPresent(DealProgress.self, forKey: .progress)
        household = try container.decodeIfPresent(DealHousehold.self, forKey: .household)
        gigId = try? container.nestedContainer(keyedBy: TermsKeys.self, forKey: .terms).decodeIfPresent(String.self, forKey: .gigId)
        terms = switch role {
        case "helper": try container.decodeIfPresent(HelperTerms.self, forKey: .terms).map(Terms.helper)
        case "poster": try container.decodeIfPresent(PosterTerms.self, forKey: .terms).map(Terms.poster)
        case "buyer": try container.decodeIfPresent(BuyerTerms.self, forKey: .terms).map(Terms.buyer)
        case "seller": try container.decodeIfPresent(SellerTerms.self, forKey: .terms).map(Terms.seller)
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
        /// "See the sale": what its way in is called.
        public let button: String?
    }

    public let title: String
    /// The first says what pauses; each other one is a promise that stays.
    public let cards: [Card]
    public let note: String?
    public let yes: String
    public let no: String
}
