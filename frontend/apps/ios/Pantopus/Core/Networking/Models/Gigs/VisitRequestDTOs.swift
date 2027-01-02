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
        public let minutes: Int?
    }

    public struct Paid: Decodable, Sendable, Hashable {
        public let allowed: Bool
        public let line: String?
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
    public let paid: Paid
    public let rules: Rules

    private enum CodingKeys: String, CodingKey {
        case refusal, helper, source, paid, rules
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

    /// Both said yes, and nothing is held. The helper reads nothing in it.
    public struct Unpaid: Decodable, Sendable, Hashable {
        /// Why, shown as it is.
        public let line: String?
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
    public let unpaid: Unpaid?
    public let notHeld: NotHeld?

    private enum CodingKeys: String, CodingKey {
        case id, version, role, state, can, title, description, category, includes, asked, change, note, answer, agreed, other, source
        case endedBy = "ended_by"
        case timeZone = "time_zone"
        case answerBy = "answer_by"
        case endedAt = "ended_at"
        case taskId = "task_id"
        case yourTime = "your_time"
        case canAskAgain = "can_ask_again"
        case unpaid
        case notHeld = "not_held"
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

    private enum CodingKeys: String, CodingKey {
        case start, minutes, price, title, description, note
        case requestId = "request_id"
    }
}

public struct VisitAnswerBody: Encodable, Sendable, Hashable {
    /// As it was read.
    public let version: Int
    /// `yes`, `no`, `suggest` or `take_back`.
    public let answer: String
    public var reason: String?
    public var note: String?
    public var start: String?
    public var minutes: Int?
    public var price: Double?
}
