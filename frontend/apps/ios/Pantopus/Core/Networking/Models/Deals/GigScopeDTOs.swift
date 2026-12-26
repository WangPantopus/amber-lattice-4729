//
//  GigScopeDTOs.swift
//  Pantopus
//
//  What a job must include and what a bid says about it (`docs/product/deal-agent/02-pilot-contract.md`, sections 3 to
//  5), while `gig_scope` is on. The rows come from the category's own list on the server; an answer nobody gave is
//  "unsure", never a yes. Money is whole cents, and its words are the server's.
//

import Foundation

/// `POST /api/gigs/requirements { category, text }`: what a job of this kind can include.
public struct GigRequirementsResponse: Decodable, Sendable, Hashable {
    public let category: String?
    /// The most a poster can choose.
    public let max: Int
    /// Empty for a kind of work without a list: the step is left out.
    public let items: [GigRequirementOption]
    public let extras: [GigExtraOption]
    /// A row that could be remembered for this kind of work (contract 10, section 4).
    public let suggestion: LearningSuggestion?

    private enum CodingKeys: String, CodingKey {
        case category, max, items, extras, suggestion
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        category = try container.decodeIfPresent(String.self, forKey: .category)
        max = try container.decodeIfPresent(Int.self, forKey: .max) ?? 6
        items = try container.decodeIfPresent([GigRequirementOption].self, forKey: .items) ?? []
        extras = try container.decodeIfPresent([GigExtraOption].self, forKey: .extras) ?? []
        suggestion = try container.decodeIfPresent(LearningSuggestion.self, forKey: .suggestion)
    }
}

/// One row a poster can ask for.
public struct GigRequirementOption: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    /// `supply` (someone brings it), `work` or `fee`.
    public let kind: String?
    /// The row when the poster has it: "I have a rake and bags". Only a supply has one.
    public let posterLabel: String?
    /// The task's own words name it.
    public let picked: Bool?
    /// One or two words for a list ("Haul-away"), and inside a sentence ("haul-away").
    public let short: String?
    public let noun: String?
    /// The job itself: a list leaves it out while there is more to say.
    public let core: Bool?
    /// What a helper who leaves it out is told: "The poster sees \u{201C}No haul-away\u{201D}."
    public let excludedLine: String?
    /// It was ticked from what the person let Pantopus remember.
    public let fromMemory: LearningTicked?

    public var id: String {
        key
    }

    public var isSupply: Bool {
        kind == "supply" && posterLabel != nil
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, kind, picked, short, noun, core
        case posterLabel = "poster_label"
        case excludedLine = "excluded_line"
        case fromMemory = "from_memory"
    }
}

/// Something a helper can charge for beside the work, as a named part of the total.
public struct GigExtraOption: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    /// "bag"; nil when it is one thing.
    public let unit: String?
    public let maxQuantity: Int?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, unit
        case maxQuantity = "max_quantity"
    }
}

/// One thing a task asks for, as it is sent and kept with a draft.
public struct GigRequirementChoice: Codable, Sendable, Hashable, Identifiable {
    public enum Provider: String, Codable, Sendable {
        case helper, poster
    }

    public let key: String
    /// Who brings it; only a supply can be the poster's.
    public var by: Provider

    public init(key: String, by: Provider = .helper) {
        self.key = key
        self.by = by
    }

    public var id: String {
        key
    }
}

/// One thing a task asks for, as everyone reads it on the task.
public struct GigRequirementRow: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let by: String?
    public let label: String
    public let kind: String?

    public var id: String {
        key
    }

    /// The poster has it, so no helper answers for it.
    public var isPosters: Bool {
        by == "poster"
    }
}

public enum GigScopeAnswer: String, Codable, Sendable, CaseIterable, Hashable {
    case included, excluded, unsure

    /// A word this app doesn't know is no answer, and never a yes.
    public init(from decoder: any Decoder) throws {
        self = try Self(rawValue: decoder.singleValueContainer().decode(String.self)) ?? .unsure
    }
}

/// What a bid says about the task's rows, and what part of its total is for what.
public struct GigBidScope: Codable, Sendable, Hashable {
    public struct Answer: Codable, Sendable, Hashable {
        public let key: String
        public let answer: GigScopeAnswer
    }

    public struct Extra: Codable, Sendable, Hashable {
        public let key: String
        public let quantity: Int
        public let amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case key, quantity
            case amountCents = "amount_cents"
        }
    }

    /// The task's `scope_version` that was on the screen.
    public let version: Int?
    public let answers: [Answer]
    public let extras: [Extra]
}

/// A row a counter-offer asks for beside the price.
public struct GigCounterInclude: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String

    public var id: String {
        key
    }
}

// MARK: - What the helper takes home

/// The helper's own numbers for one trip. Theirs alone: they are sent for the sum and kept nowhere.
public struct GigBidTrip: Codable, Sendable, Hashable {
    public var minutes: Int
    public var miles: Double
    public var centsPerMile: Int
    public var otherMinutes: Int

    private enum CodingKeys: String, CodingKey {
        case minutes, miles
        case centsPerMile = "cents_per_mile"
        case otherMinutes = "other_minutes"
    }
}

/// `POST /api/gigs/:id/bid-preview`: nothing is stored and nobody is told.
public struct GigBidPreviewBody: Encodable, Sendable {
    public let bidAmount: Double
    public let startsAt: String?
    public let endsAt: String?
    public let scope: GigBidScope?
    /// Left out the first time: the server starts from the helper's own preferences.
    public let trip: GigBidTrip?

    private enum CodingKeys: String, CodingKey {
        case scope, trip
        case bidAmount = "bid_amount"
        case startsAt = "starts_at"
        case endsAt = "ends_at"
    }
}

public struct GigBidPreviewResponse: Decodable, Sendable, Hashable {
    public struct Rate: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
        /// `info`, or `warn` under the helper's own minimum.
        public let tone: String?
    }

    public struct Warning: Decodable, Sendable, Hashable {
        /// `overlap`, `short_gap` or `missing`. None of them stops the bid.
        public let kind: String
        public let line: String
    }

    public let title: String
    public let work: [DealRowDTO]
    public let money: [DealRowDTO]
    /// Nil while nobody has said how long it takes.
    public let rate: Rate?
    public let note: String?
    public let trip: GigBidTrip
    /// The smallest whole-dollar bid that reaches the helper's minimum.
    public let leastCents: Int?
    public let warnings: [Warning]?
    public let button: String

    private enum CodingKeys: String, CodingKey {
        case title, work, money, rate, note, trip, warnings, button
        case leastCents = "least_cents"
    }
}

// MARK: - Compare bids

/// `GET /api/gigs/:id/compare`: the poster's page of bids side by side (section 6).
public struct GigCompareResponse: Decodable, Sendable, Hashable {
    /// Which bid Pantopus would pick, and why. The poster's alone.
    public struct Recommendation: Decodable, Sendable, Hashable {
        public let bidId: String
        public let title: String
        public let line: String

        private enum CodingKeys: String, CodingKey {
            case title, line
            case bidId = "bid_id"
        }
    }

    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    /// The poster's own instruction for this task.
    public struct Deal: Decodable, Sendable, Hashable {
        public let id: String
        /// `on`, `paused` or `over`.
        public let state: String?
        public let revision: Int?
        /// `assist` or `negotiate`.
        public let level: String?
        /// `handle` where it also reserves one helper by itself.
        public let chosenLevel: String?

        private enum CodingKeys: String, CodingKey {
            case id, state, revision, level
            case chosenLevel = "chosen_level"
        }
    }

    /// On a price the poster set people make offers: the server counts "2 people" there, "2 bids" elsewhere.
    public var speaksOfOffers: Bool {
        countLine?.contains("bid") == false
    }

    public let gigId: String
    public let title: String
    public let countLine: String?
    public let subjectLine: String?
    /// In the server's order: never sorted here.
    public let bids: [GigCompareBid]
    public let recommendation: Recommendation?
    /// There are bids and none to recommend.
    public let noPick: String?
    public let reviewLine: String?
    /// When the first of them closes: the page is read again then.
    public let reviewBy: String?
    public let profilesLabel: String?
    public let empty: Words?
    public let deal: Deal?
    /// People who suggested terms and have no bid yet.
    public let talks: [GigTalkItem]?
    /// The one Pantopus reserved for a poster who let it handle everything.
    public let reservation: GigReservation?
    /// Somebody is booked: that stands where the recommendation stood.
    public let booked: Booked?

    public struct Booked: Decodable, Sendable, Hashable {
        /// "You booked Jamie".
        public let title: String
        public let line: String?
        public let badge: DealBadge?
        /// "See the booking".
        public let button: String?
    }

    private enum CodingKeys: String, CodingKey {
        case title, bids, recommendation, empty, deal, talks, reservation, booked
        case gigId = "gig_id"
        case countLine = "count_line"
        case subjectLine = "subject_line"
        case noPick = "no_pick"
        case reviewLine = "review_line"
        case reviewBy = "review_by"
        case profilesLabel = "profiles_label"
    }
}

public struct GigCompareBid: Decodable, Sendable, Hashable, Identifiable {
    public struct Person: Decodable, Sendable, Hashable {
        /// Their account, in a discussion; a bid says it itself.
        public let userId: String?
        public let name: String
        public let handle: String?
        public let photoUrl: String?
        public let initials: String?
        public let ratingLine: String?
        public let ratingShort: String?
        /// "Verified home", "Hired before".
        public let badges: [String]?

        /// Someone who made an offer on an item: their name and photo alone.
        init(name: String, photoUrl: String?) {
            self.name = name
            self.photoUrl = photoUrl
            (userId, handle, initials) = (nil, nil, nil)
            (ratingLine, ratingShort, badges) = (nil, nil, nil)
        }

        private enum CodingKeys: String, CodingKey {
            case name, handle, initials, badges
            case userId = "user_id"
            case photoUrl = "photo_url"
            case ratingLine = "rating_line"
            case ratingShort = "rating_short"
        }
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public enum Mark: String, Sendable {
            case yes, no, unknown
        }

        public let key: String
        private let mark: String?
        public let text: String

        public var id: String {
            key
        }

        /// One this app doesn't know reads as not said, never as a yes.
        public var known: Mark {
            mark.flatMap(Mark.init(rawValue:)) ?? .unknown
        }
    }

    public struct Review: Decodable, Sendable, Hashable {
        /// "Review $85 booking".
        public let label: String
        public let enabled: Bool
        /// Why it can't be taken now, under the gray button.
        public let why: String?
    }

    /// A second button: "Ask for a change", "Take back $80".
    public struct Act: Decodable, Sendable, Hashable {
        public let label: String
    }

    /// "Suggest a change": an offer for discussion, in place of `counter` (`05-negotiation-contract.md`, section 6).
    public struct Propose: Decodable, Sendable, Hashable {
        public let label: String
        public let form: GigTalkForm?
        /// What this bid leaves open.
        public let canAsk: [GigTalkPoint]?

        private enum CodingKeys: String, CodingKey {
            case label, form
            case canAsk = "can_ask"
        }
    }

    /// The discussion this bid is in.
    public struct Talk: Decodable, Sendable, Hashable {
        public let id: String
        public let state: String
        /// `you`, `them` or nil.
        public let waitingOn: String?
        /// "Waiting for Alex. Open until Sat at 4 PM."
        public let line: String
        public let badge: DealBadge?

        public var isLive: Bool {
            GigTalkState.isLive(state)
        }

        private enum CodingKeys: String, CodingKey {
            case id, state, line, badge
            case waitingOn = "waiting_on"
        }
    }

    public let id: String
    public let userId: String?
    /// These two go back with the yes, so nothing is booked that the poster didn't see.
    public let updatedAt: String?
    public let amountCents: Int
    public let person: Person
    public let totalLine: String
    public let totalShort: String?
    public let scopeLine: String?
    public let scopeShort: String?
    /// `complete`, `partial`, `unknown` or `none`.
    public let scopeState: String?
    public let rows: [Row]?
    public let timeLine: String?
    public let extras: [DealRowDTO]?
    public let feeLine: DealRowDTO?
    /// The helper's own words, never a fact.
    public let message: String?
    public let review: Review
    public let counter: Act?
    /// While a change that was asked for waits for an answer.
    public let takeBack: Act?
    /// What came of one: "Alex said no to $80."
    public let counterLine: String?
    public let status: String?
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?
    public let propose: Propose?
    public let talk: Talk?
    /// "Pantopus, for Alex": it said yes for them.
    public let byLine: String?

    /// Its payment was begun and not finished: "Finish $85 booking".
    public var isBeingPaid: Bool {
        status == "pending_payment"
    }

    /// Everything the helper was asked for is part of it.
    public var isComplete: Bool {
        scopeState == "complete"
    }

    private enum CodingKeys: String, CodingKey {
        case id, person, rows, extras, message, review, counter, status, badge, propose, talk
        case userId = "user_id"
        case updatedAt = "updated_at"
        case amountCents = "amount_cents"
        case totalLine = "total_line"
        case totalShort = "total_short"
        case scopeLine = "scope_line"
        case scopeShort = "scope_short"
        case scopeState = "scope_state"
        case timeLine = "time_line"
        case feeLine = "fee_line"
        case takeBack = "take_back"
        case counterLine = "counter_line"
        case byLine = "by_line"
    }
}

/// The bid as it was on the screen, with a yes to it: anything else now is `409 BID_CHANGED`.
public struct GigExpectedBid: Codable, Sendable, Hashable {
    public let amountCents: Int
    public let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
        case updatedAt = "updated_at"
    }
}

public struct AcceptBidBody: Encodable, Sendable {
    public let expected: GigExpectedBid
}

/// `GET /api/gigs/:id/bids/:bidId/counter-draft`: a change to ask for, which the poster edits and sends (section 7).
public struct GigCounterDraftResponse: Decodable, Sendable, Hashable {
    public let title: String
    /// "$70 · no haul-away".
    public let bidLine: String?
    /// Only with a labeled typical price behind it; never the poster's limit.
    public let amountCents: Int?
    public let amountNote: String?
    public let include: [GigCounterInclude]
    public let message: String?
    /// "Send to Alex".
    public let button: String
    public let after: String?
    public let expiresLine: String?

    private enum CodingKeys: String, CodingKey {
        case title, include, message, button, after
        case bidLine = "bid_line"
        case amountCents = "amount_cents"
        case amountNote = "amount_note"
        case expiresLine = "expires_line"
    }
}

/// A yes to a counter-offer that also asks for more work names that work.
public struct AcceptCounterBody: Encodable, Sendable {
    public let include: [String]
}
