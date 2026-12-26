//
//  GigTalkDTOs.swift
//  Pantopus
//
//  Offers for discussion on a task (`docs/product/deal-agent/05-negotiation-contract.md`). In the code and the addresses a
//  discussion is a "talk"; people never read that word. Both sides see the same steps. What an offer comes to, whether it is
//  inside a limit, and why Pantopus did something are the reader's alone: never logged, counted or sent anywhere.
//

import Foundation

/// The other person on a page of discussions: as on Compare bids, with their account.
public typealias GigTalkPerson = GigCompareBid.Person

/// An offer's terms: the only fields there are. The server refuses any other.
public struct GigTalkTerms: Codable, Sendable, Hashable {
    public struct Answer: Codable, Sendable, Hashable {
        public let key: String
        /// `included`, `excluded`, `poster` (the poster has it) and, only in an answer to a question, `unsure`.
        public let answer: String
    }

    public var scopeVersion: Int
    /// The whole price with its extras, in cents. Nil only in a form nobody filled in yet.
    public var totalCents: Int?
    public var startsAt: String?
    public var endsAt: String?
    /// How long, where there is no time.
    public var durationMinutes: Int?
    public var answers: [Answer]
    public var extras: [GigBidScope.Extra]

    private enum CodingKeys: String, CodingKey {
        case answers, extras
        case scopeVersion = "scope_version"
        case totalCents = "total_cents"
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case durationMinutes = "duration_minutes"
    }
}

/// One offer as it reads: the price, what is different from the one before, the time, and what is in it.
public struct GigTalkOffer: Decodable, Sendable, Hashable {
    /// "$85 total".
    public let priceLine: String
    public let timeLine: String?
    /// "9–10 AM · Bagging only. No haul-away."
    public let line: String?
    public let rows: [GigCompareBid.Row]
    /// For an item: "Pickup", "Today · 4–5 PM".
    public let itemRows: [DealRowDTO]
    public let extras: [DealRowDTO]
    /// "$5 more", "10–11 AM instead of 9–10 AM".
    public let changes: [String]

    private enum CodingKeys: String, CodingKey {
        case line, rows, extras, changes
        case priceLine = "price_line"
        case timeLine = "time_line"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        priceLine = try container.decode(String.self, forKey: .priceLine)
        timeLine = try container.decodeIfPresent(String.self, forKey: .timeLine)
        line = try container.decodeIfPresent(String.self, forKey: .line)
        // A task's say what is and isn't in it; an item's are a label and a value.
        let marked = try? container.decodeIfPresent([GigCompareBid.Row].self, forKey: .rows)
        rows = marked ?? []
        itemRows = marked == nil ? (try? container.decodeIfPresent([DealRowDTO].self, forKey: .rows)) ?? [] : []
        extras = try container.decodeIfPresent([DealRowDTO].self, forKey: .extras) ?? []
        changes = try container.decodeIfPresent([String].self, forKey: .changes) ?? []
    }
}

/// What an offer comes to for whoever reads it. Theirs alone.
public struct GigTalkMoney: Decodable, Sendable, Hashable {
    public struct Warning: Decodable, Sendable, Hashable {
        public let kind: String?
        /// "You'll need help loading.", over its line.
        public let title: String?
        public let line: String
    }

    public let rows: [DealRowDTO]
    /// "Within your $90 limit.", "Estimated $44 per hour. $66 for 90 minutes after travel."
    public let line: String?
    /// `info` or `warn`.
    public let tone: String?
    public let warnings: [Warning]?
}

/// What the sheet for an offer starts with, and what can be chosen in it.
public struct GigTalkForm: Decodable, Sendable, Hashable {
    public struct Choice: Decodable, Sendable, Hashable {
        public let answer: String
        /// In the reader's words: "I bring it", "They have it".
        public let label: String
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let choices: [Choice]

        public var id: String {
            key
        }
    }

    /// The task's own time, where it has one.
    public struct Window: Decodable, Sendable, Hashable {
        public let opensAt: String?
        public let closesAt: String?

        public init(opensAt: String?, closesAt: String?) {
            self.opensAt = opensAt
            self.closesAt = closesAt
        }

        private enum CodingKeys: String, CodingKey {
            case opensAt = "opens_at"
            case closesAt = "closes_at"
        }
    }

    public let terms: GigTalkTerms
    public let rows: [Row]
    public let extras: [GigExtraOption]
    public let window: Window?
    public let timeZone: String?

    private enum CodingKeys: String, CodingKey {
        case terms, rows, extras, window
        case timeZone = "time_zone"
    }
}

/// Something an offer leaves open, which can be asked once.
public struct GigTalkPoint: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String

    public init(id: String, label: String) {
        self.id = id
        self.label = label
    }
}

/// `GET /api/gigs/:gigId/talks/:talkId`: a discussion as one of its two people reads it (section 5).
public struct GigTalkPage: Decodable, Sendable, Hashable {
    public struct Status: Decodable, Sendable, Hashable {
        /// "FOR DISCUSSION", "TERMS SETTLED", "ENDED".
        public let label: String
        public let line: String
    }

    public struct Step: Decodable, Sendable, Hashable {
        public let revision: Int
        /// `offer`, `question`, `answer`, `agree` or `pass`.
        public let kind: String
        public let mine: Bool
        /// "You", "Alex’s bid", "Pantopus, for Maya": always shown.
        public let by: String
        /// Pantopus wrote it.
        public let automatic: Bool
        public let whenLine: String?
        public let title: String
        public let offer: GigTalkOffer?

        private enum CodingKeys: String, CodingKey {
            case revision, kind, mine, by, automatic, title, offer
            case whenLine = "when_line"
        }
    }

    public struct Turns: Decodable, Sendable, Hashable {
        public let line: String?
    }

    /// A question that waits for the reader.
    public struct Question: Decodable, Sendable, Hashable {
        public let line: String
        public let rows: [GigTalkForm.Row]
        public let asksTime: Bool
        public let asksLength: Bool

        private enum CodingKeys: String, CodingKey {
            case line, rows
            case asksTime = "asks_time"
            case asksLength = "asks_length"
        }
    }

    /// The settled terms as a bid: it is sent exactly as it is here.
    public struct Send: Decodable, Sendable, Hashable {
        /// `POST`, or `PUT` where there is a bid already.
        public struct Review: Decodable, Sendable, Hashable {
            public let note: String?
        }

        public let method: String
        public let path: String
        public let body: JSONValue
        /// Read before an offer on an item goes out.
        public let review: Review?
    }

    /// The reader's own instruction, where it speaks here.
    public struct Agent: Decodable, Sendable, Hashable {
        public struct Why: Decodable, Sendable, Hashable {
            public let revision: Int?
            public let line: String
        }

        public let dealId: String
        public let on: Bool
        public let line: String?
        public let why: [Why]?

        private enum CodingKeys: String, CodingKey {
            case on, line, why
            case dealId = "deal_id"
        }
    }

    /// A button, in the server's order; one this app doesn't know is left out.
    public struct Control: Decodable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Sendable {
            case agree = "talk_agree"
            case edit = "talk_edit"
            case ask = "talk_ask"
            case answer = "talk_answer"
            case sendBid = "talk_send_bid"
            case book = "talk_book"
            case takeOver = "talk_take_over"
            case pass = "talk_pass"
            /// For an item: the buyer sends what was settled, and the seller accepts it.
            case sendOffer = "talk_send_offer"
            case accept = "talk_accept"
        }

        public let kind: String
        public let label: String
        /// `plain`, `filled` or `destructive`.
        public let style: String?
        public let enabled: Bool
        /// Why it is gray, under it.
        public let why: String?
        public let confirm: AITakenCareRowDTO.Confirm?
        public let link: String?
        /// The offer a seller's yes is about, and what goes back so that it counts for that one alone.
        public let offerId: String?
        public let termsKey: String?

        private enum CodingKeys: String, CodingKey {
            case kind, label, style, enabled, why, confirm, link
            case offerId = "offer_id"
            case termsKey = "terms_key"
        }

        public var id: String {
            kind
        }

        public var known: Kind? {
            Kind(rawValue: kind)
        }
    }

    public let id: String
    /// The task it is about; empty where it is about an item.
    public let gigId: String
    public let listingId: String?
    public let title: String
    /// `poster` or `helper`; about an item `seller` or `buyer`.
    public let you: String
    public let with: GigTalkPerson
    /// `open`, `agreed`, `committed`, `passed`, `expired` or `closed`.
    public let state: String
    /// Counts up with each step: a step says which one it answers.
    public let revision: Int
    public let status: Status
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?
    /// The page is read again when this has passed.
    public let answerBy: String?
    public let steps: [Step]
    /// The step a yes is about.
    public let onTable: Int
    public let turns: Turns?
    public let note: String?
    public let money: GigTalkMoney?
    public let question: Question?
    public let canAsk: [GigTalkPoint]?
    public let form: GigTalkForm?
    public let itemForm: ItemTalkForm?
    public let send: Send?
    public let agent: Agent?
    public let controls: [Control]
    public let timeZone: String?

    private enum CodingKeys: String, CodingKey {
        case id, title, you, with, state, revision, status, badge, steps, turns, note, money, question, form, send, agent, controls
        case gigId = "gig_id"
        case listingId = "listing_id"
        case answerBy = "answer_by"
        case onTable = "on_table"
        case canAsk = "can_ask"
        case timeZone = "time_zone"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        id = try box.decode(String.self, forKey: .id)
        gigId = try box.decodeIfPresent(String.self, forKey: .gigId) ?? ""
        listingId = try box.decodeIfPresent(String.self, forKey: .listingId)
        title = try box.decode(String.self, forKey: .title)
        you = try box.decode(String.self, forKey: .you)
        with = try box.decode(GigTalkPerson.self, forKey: .with)
        state = try box.decode(String.self, forKey: .state)
        revision = try box.decode(Int.self, forKey: .revision)
        status = try box.decode(Status.self, forKey: .status)
        badge = try box.decodeIfPresent(DealBadge.self, forKey: .badge)
        answerBy = try box.decodeIfPresent(String.self, forKey: .answerBy)
        steps = try box.decode([Step].self, forKey: .steps)
        onTable = try box.decode(Int.self, forKey: .onTable)
        turns = try box.decodeIfPresent(Turns.self, forKey: .turns)
        note = try box.decodeIfPresent(String.self, forKey: .note)
        money = try box.decodeIfPresent(GigTalkMoney.self, forKey: .money)
        question = try box.decodeIfPresent(Question.self, forKey: .question)
        canAsk = try box.decodeIfPresent([GigTalkPoint].self, forKey: .canAsk)
        form = listingId == nil ? try box.decodeIfPresent(GigTalkForm.self, forKey: .form) : nil
        itemForm = listingId == nil ? nil : try box.decodeIfPresent(ItemTalkForm.self, forKey: .form)
        send = try box.decodeIfPresent(Send.self, forKey: .send)
        agent = try box.decodeIfPresent(Agent.self, forKey: .agent)
        controls = try box.decode([Control].self, forKey: .controls)
        timeZone = try box.decodeIfPresent(String.self, forKey: .timeZone)
    }

    public var isHelpers: Bool {
        you == "helper"
    }

    /// About an item, for who sells it.
    public var isSellers: Bool {
        you == "seller"
    }

    public var isLive: Bool {
        GigTalkState.isLive(state)
    }
}

public enum GigTalkState {
    /// It still goes on: an answer is waited for, or the terms are settled and nothing is booked.
    public static func isLive(_ state: String) -> Bool {
        ["open", "agreed"].contains(state)
    }
}

/// A discussion in a list: who, the newest offer, whose turn.
public struct GigTalkItem: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let gigId: String
    public let with: GigTalkPerson
    public let state: String
    /// `you`, `them` or nil.
    public let waitingOn: String?
    /// "$85 on the table".
    public let line: String
    /// "Your answer. Open until Sat at 4 PM."
    public let statusLine: String
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?
    /// Which task, on a deal's own page.
    public let title: String?

    public var isLive: Bool {
        GigTalkState.isLive(state)
    }

    private enum CodingKeys: String, CodingKey {
        case id, with, state, line, title, badge
        case gigId = "gig_id"
        case waitingOn = "waiting_on"
        case statusLine = "status_line"
    }
}

/// `GET /api/gigs/:gigId/talks`: a helper's own discussion on a task, and whether one can begin.
public struct GigTalkList: Decodable, Sendable, Hashable {
    /// "Suggest terms first", under "Send a bid".
    public struct Start: Decodable, Sendable, Hashable {
        public let label: String
        public let line: String
        public let form: GigTalkForm
    }

    public let you: String?
    public let talks: [GigTalkItem]
    public let start: Start?
}

/// What an offer says and comes to, before it is sent.
public struct GigTalkPreview: Decodable, Sendable, Hashable {
    public let title: String
    public let offer: GigTalkOffer
    public let money: GigTalkMoney?
    public let note: String?
    public let turnsLine: String?
    /// "Send $80 to Alex".
    public let button: String

    private enum CodingKeys: String, CodingKey {
        case title, offer, money, note, button
        case turnsLine = "turns_line"
    }
}

/// An answer to a question: only what was asked.
public struct GigTalkReply: Encodable, Sendable, Hashable {
    public var answers: [GigTalkTerms.Answer]
    public var startsAt: String?
    public var endsAt: String?
    public var durationMinutes: Int?

    private enum CodingKeys: String, CodingKey {
        case answers
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case durationMinutes = "duration_minutes"
    }
}

/// The body of every step. `requestId` is new for each tap and kept for a retry of that tap, so nothing counts twice.
public struct GigTalkStepBody: Encodable, Sendable {
    public var requestId: String?
    /// The one on the screen.
    public var revision: Int?
    public var talkId: String?
    public var bidId: String?
    /// The waiting offer on an item that a seller answers.
    public var offerId: String?
    public var terms: GigTalkTerms?
    public var itemTerms: ItemTerms?
    public var about: [String]?
    public var answer: GigTalkReply?

    public init(offerId: String? = nil, itemTerms: ItemTerms) {
        self.offerId = offerId
        self.itemTerms = itemTerms
    }

    public init(
        requestId: String? = nil,
        revision: Int? = nil,
        talkId: String? = nil,
        bidId: String? = nil,
        terms: GigTalkTerms? = nil,
        about: [String]? = nil,
        answer: GigTalkReply? = nil
    ) {
        self.requestId = requestId
        self.revision = revision
        self.talkId = talkId
        self.bidId = bidId
        self.terms = terms
        self.about = about
        self.answer = answer
    }

    private enum CodingKeys: String, CodingKey {
        case revision, terms, about, answer
        case requestId = "request_id"
        case talkId = "talk_id"
        case bidId = "bid_id"
        case offerId = "offer_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encodeIfPresent(requestId, forKey: .requestId)
        try box.encodeIfPresent(revision, forKey: .revision)
        try box.encodeIfPresent(talkId, forKey: .talkId)
        try box.encodeIfPresent(bidId, forKey: .bidId)
        try box.encodeIfPresent(offerId, forKey: .offerId)
        if let itemTerms { try box.encode(itemTerms, forKey: .terms) } else { try box.encodeIfPresent(terms, forKey: .terms) }
        try box.encodeIfPresent(about, forKey: .about)
        try box.encodeIfPresent(answer, forKey: .answer)
    }
}
