//
//  VisitRequestDTOs.swift
//  Pantopus
//
//  Asking a helper a person already had for one new visit, in private (`backend/services/gig/bookAgain.js`). Only these two read it.
//  No answer holds a street, how to get in, or the notes of the earlier visit.
//

import Foundation

/// A start, a length and a price: what was asked, suggested or agreed.
public struct VisitTerms: Codable, Sendable, Hashable {
    public let start: String
    public let minutes: Int?
    public let price: Double
}

public struct VisitPerson: Decodable, Sendable, Hashable {
    public let id: String
    public let name: String
    public let photoUrl: String?
    /// What a poster reads of the helper. Without a rating nobody reviewed them yet.
    public let rating: Double?
    public let reviews: Int?
    /// What the helper reads of the poster.
    public let verifiedHome: Bool?
    public let miles: Int?

    private enum CodingKeys: String, CodingKey {
        case id, name, rating, reviews, miles
        case photoUrl = "photo_url"
        case verifiedHome = "verified_home"
    }
}

/// The finished task it began from.
public struct VisitEarlierTask: Decodable, Sendable, Hashable {
    public let id: String
    public let title: String
    public let price: Double?
    public let doneAt: String?

    private enum CodingKeys: String, CodingKey {
        case id, title, price
        case doneAt = "done_at"
    }
}

/// One thing the job includes, or that one of the two brings.
public struct VisitIncluded: Decodable, Sendable, Hashable {
    public let key: String
    public let label: String
    /// `helper` or `poster`, for what the job includes.
    public let by: String?
}

/// What a price comes to, as the server worked it out: nobody else does. In dollars.
public struct VisitSums: Decodable, Sendable, Hashable {
    public let total: Double
    public let fee: Double
    public let helperGets: Double
    /// The lower fee of two who have done this before.
    public let isRepeat: Bool?

    private enum CodingKeys: String, CodingKey {
        case total, fee
        case helperGets = "helper_gets"
        case isRepeat = "repeat"
    }
}

/// One of the poster's own cards. Only they read it.
public struct VisitCard: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// "Visa ending in 4242", shown as it is.
    public let name: String
    public let expired: Bool?
    /// A visit that is over by then has its money held at the last yes; a later one the day before it starts.
    public let heldAtOnceUntil: String?
    /// By when a visit has to be over on this card. Nil: not known.
    public let goodUntil: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, expired
        case heldAtOnceUntil = "held_at_once_until"
        case goodUntil = "good_until"
    }
}

/// `GET /api/gigs/:gigId/book-again`.
public struct BookAgainPage: Decodable, Sendable, Hashable {
    public struct Refusal: Decodable, Sendable, Hashable {
        public let line: String
    }

    public struct Start: Decodable, Sendable, Hashable {
        public let title: String
        public let description: String?
        public let category: String?
        public let includes: [VisitIncluded]?
        /// The task's own list and its other answers, which go along as they are.
        public let items: [GigItemDTO]?
        public let answers: [GigAnswerDTO]?
        public let minutes: Int?
        public let price: Double?
    }

    /// Whether a visit can have a price yet, and what holds for its money.
    public struct Paid: Decodable, Sendable, Hashable {
        public let allowed: Bool
        public let line: String?
        public let cards: [VisitCard]?
    }

    public struct Rules: Decodable, Sendable, Hashable {
        public let answerHours: Int
        public let furthestDays: Int
        public let shortestMinutes: Int
        public let longestMinutes: Int

        private enum CodingKeys: String, CodingKey {
            case answerHours = "answer_hours"
            case furthestDays = "furthest_days"
            case shortestMinutes = "shortest_minutes"
            case longestMinutes = "longest_minutes"
        }
    }

    public let canAsk: Bool
    /// One from this task waits already: it is opened instead of the form.
    public let requestId: String?
    public let refusal: Refusal?
    public let helper: VisitPerson?
    public let source: VisitEarlierTask
    public let startFrom: Start
    /// What was told about the earlier visit alone, and isn't taken along.
    public let leftOut: [VisitIncluded]
    public let timeZone: String?
    /// Of the price that was asked about.
    public let sums: VisitSums?
    public let paid: Paid
    public let rules: Rules

    private enum CodingKeys: String, CodingKey {
        case refusal, helper, source, sums, paid, rules
        case canAsk = "can_ask"
        case requestId = "request_id"
        case startFrom = "start_from"
        case leftOut = "left_out"
        case timeZone = "time_zone"
    }
}

/// One request, as the one of the two who reads it may see it. What they can do is in `can` alone.
public struct VisitRequest: Decodable, Sendable, Hashable, Identifiable {
    public struct Change: Decodable, Sendable, Hashable {
        public let start: String
        public let minutes: Int?
        public let price: Double
        public let note: String?

        public var terms: VisitTerms {
            VisitTerms(start: start, minutes: minutes, price: price)
        }
    }

    public struct Answer: Decodable, Sendable, Hashable {
        /// `busy` or `break`. "I'd rather not say" reaches nobody.
        public let reason: String?
        public let note: String?
    }

    /// Why nothing was held. The helper reads nothing in it.
    public struct Unpaid: Decodable, Sendable, Hashable {
        /// Shown as it is.
        public let line: String?
        /// The same card can't do it, however often it is asked.
        public let anotherCard: Bool?

        private enum CodingKeys: String, CodingKey {
            case line
            case anotherCard = "another_card"
        }
    }

    /// A booked visit whose money isn't held yet, or any more.
    public struct NotHeld: Decodable, Sendable, Hashable {
        /// Shown as it is, to both.
        public let line: String
    }

    public let id: String
    public let version: Int
    public let role: String
    public let state: String
    public let endedBy: String?
    public let can: [String]
    public let title: String
    public let description: String?
    public let category: String?
    public let includes: [VisitIncluded]?
    /// The finished task's own list and its other answers, which went along with the request.
    public let items: [GigItemDTO]?
    public let answers: [GigAnswerDTO]?
    /// What was asked first. It stays so after a change was agreed.
    public let asked: VisitTerms
    public let timeZone: String?
    public let answerBy: String?
    public let endedAt: String?
    public let change: Change?
    public let note: String?
    public let answer: Answer?
    public let agreed: VisitTerms?
    public let taskId: String?
    /// Nil: that account is gone.
    public let other: VisitPerson?
    public let source: VisitEarlierTask?
    /// `free`, `busy` or `unclear`, for the helper alone.
    public let yourTime: String?
    public let canAskAgain: Bool
    /// Of the price on the table, for both, until somebody is booked.
    public let sums: VisitSums?
    /// The card it is held on, for the poster alone.
    public let card: VisitCard?
    public let unpaid: Unpaid?
    public let notHeld: NotHeld?

    private enum CodingKeys: String, CodingKey {
        case id, version, role, state, can, title, description, category, includes, asked, change, note, answer, agreed, other, source
        case items, answers, sums, card, unpaid
        case notHeld = "not_held"
        case endedBy = "ended_by"
        case timeZone = "time_zone"
        case answerBy = "answer_by"
        case endedAt = "ended_at"
        case taskId = "task_id"
        case yourTime = "your_time"
        case canAskAgain = "can_ask_again"
    }

    public var isHelpers: Bool {
        role == "helper"
    }
}

public struct VisitRequestReply: Decodable, Sendable {
    public let request: VisitRequest
}

/// `GET /api/gigs/requests`: those that wait, and those that ended in the last 30 days.
public struct VisitRequestList: Decodable, Sendable {
    public let sent: [VisitRequest]
    public let received: [VisitRequest]
}

/// What is asked. `requestId` is made once for a form and kept when the same form is sent again after a lost answer.
public struct VisitAskBody: Encodable, Sendable, Hashable {
    public var requestId: String
    public let start: String
    public let minutes: Int
    public let price: Double
    public let title: String
    public let description: String?
    public let note: String?
    /// What a price is held on. A free visit has none.
    public let cardId: String?

    private enum CodingKeys: String, CodingKey {
        case start, minutes, price, title, description, note
        case requestId = "request_id"
        case cardId = "card_id"
    }
}

public struct VisitAnswerBody: Encodable, Sendable, Hashable {
    /// As it was read.
    public let version: Int
    /// `yes`, `no`, `suggest`, `take_back` or `pay`.
    public let answer: String
    public var reason: String?
    public var note: String?
    public var start: String?
    public var minutes: Int?
    public var price: Double?
    /// The poster's, with a yes to a price and with `pay`.
    public var cardId: String?

    private enum CodingKeys: String, CodingKey {
        case version, answer, reason, note, start, minutes, price
        case cardId = "card_id"
    }
}
