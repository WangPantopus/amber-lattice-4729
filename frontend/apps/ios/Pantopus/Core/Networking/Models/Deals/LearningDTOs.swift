//
//  LearningDTOs.swift
//  Pantopus
//
//  What Pantopus may learn from, one question after something is finished, a suggestion, and one remembered preference
//  (`docs/product/deal-agent/10-learning-contract.md`). Every answer is the person's own: nothing of it is logged, counted, kept
//  on the phone or put in a link. A preference breaks a tie or fills in a form; it never allows anything.
//

import Foundation

/// One of the sources, each off at first.
public struct LearningSource: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    /// What is read, and what never is.
    public let line: String
    /// "The last 12 months, finished ones only".
    public let range: String
    public let isOn: Bool
    /// "On since December 23".
    public let sinceLine: String?

    private enum CodingKeys: String, CodingKey {
        case id, title, line, range
        case isOn = "on"
        case sinceLine = "since_line"
    }
}

/// "You chose delivery twice. Prefer delivery for large items?"
public struct LearningSuggestion: Decodable, Sendable, Hashable, Identifiable {
    public enum Answer: String, Codable, Sendable, Hashable {
        case remember, once
        // swiftlint:disable:next identifier_name
        case no
    }

    public struct Action: Decodable, Sendable, Hashable {
        public let answer: Answer
        public let label: String
    }

    public let id: String
    public let title: String
    /// "Delivery for large items".
    public let preference: String?
    /// What it would do.
    public let does: String
    public let sourceLine: String
    public let note: String
    public let actions: [Action]
    /// Goes back as it came: what is kept is what was read.
    public let seen: String

    private enum CodingKeys: String, CodingKey {
        case id, title, preference, does, note, actions, seen
        case sourceLine = "source_line"
    }
}

/// A search that changed because something was forgotten, put aside or changed: "Goes on without it.".
public struct LearningTouched: Decodable, Sendable, Hashable, Identifiable {
    public let dealId: String
    public let title: String
    public let line: String
    public let link: String?

    public var id: String {
        dealId
    }

    /// This change paused it, so it waits to be read again. One that was paused before only lost what was forgotten.
    public var waits: Bool {
        line.hasPrefix("Paused.")
    }

    private enum CodingKeys: String, CodingKey {
        case title, line, link
        case dealId = "deal_id"
    }
}

/// `GET /api/ai/learning`, and every answer that changes it.
public struct LearningPageResponse: Decodable, Sendable, Hashable {
    public struct Remembered: Decodable, Sendable, Hashable, Identifiable {
        public let memoryId: String
        /// What was suggested, as `LearningSuggestion.id` names it.
        public let key: String?
        public let title: String
        /// `in_use` or `held`.
        public let state: String?
        public let stateLine: String?

        public var id: String {
            memoryId
        }

        private enum CodingKeys: String, CodingKey {
            case title, state
            case key = "id"
            case memoryId = "memory_id"
            case stateLine = "state_line"
        }
    }

    public struct Declined: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        /// "Ask me again".
        public let label: String
    }

    /// Put aside with its source: `id` is what is remembered.
    public struct Held: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
    }

    public let title: String
    public let promise: String
    public let never: String
    public let sources: [LearningSource]
    public let suggestion: LearningSuggestion?
    public let preferences: [Remembered]
    public let declined: [Declined]
    /// After one was turned off.
    public let held: [Held]?
    public let touched: [LearningTouched]?
}

/// "Would you choose this again?", for a week after something was finished. No answer means nothing.
public struct LearningAgain: Decodable, Sendable, Hashable, Identifiable {
    public enum Answer: String, Codable, Sendable, Hashable {
        case yes
        // swiftlint:disable:next identifier_name
        case no
    }

    public struct Choice: Decodable, Sendable, Hashable {
        public let answer: Answer
        public let label: String
    }

    public struct Reason: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
    }

    /// Something for each of the two answers.
    public struct Each<Value: Decodable & Sendable & Hashable>: Decodable, Sendable, Hashable {
        public let yes: Value
        // swiftlint:disable:next identifier_name
        public let no: Value

        public subscript(_ answer: Answer) -> Value {
            answer == .yes ? yes : no
        }
    }

    public struct Problem: Decodable, Sendable, Hashable {
        public let label: String
        public let link: String?
    }

    public struct Said: Decodable, Sendable, Hashable {
        public let answer: Answer
        public let reasons: [String]
    }

    /// After a yes: the sheet opens with these, and nothing starts.
    public struct Repeat: Decodable, Sendable, Hashable {
        public let label: String
        public let role: String
        public let terms: [String: JSONValue]
        public let clock: [String: JSONValue]

        private enum CodingKeys: String, CodingKey {
            case label, role, terms
            case clock = "repeat"
        }
    }

    /// `offer` or `gig`.
    public let type: String
    public let id: String
    public let title: String
    /// "Standing desk · Bought Thursday".
    public let about: String
    public let line: String
    public let answers: [Choice]
    public let reasonsTitle: Each<String>
    public let reasons: Each<[Reason]>
    public let problem: Problem?
    public let answer: Said?
    public let again: Repeat?

    private enum CodingKeys: String, CodingKey {
        case type, id, title, about, line, answers, reasons, problem, answer
        case reasonsTitle = "reasons_title"
        case again = "repeat"
    }
}

/// "Your last seven days", of what repeats.
public struct LearningWeek: Decodable, Sendable, Hashable {
    /// Something nobody can have any more. It is over: no blame, and no button.
    public struct Missed: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let dealId: String
        public let title: String
        public let line: String
        public let missed: [Missed]
        public let link: String

        public var id: String {
            dealId
        }

        private enum CodingKeys: String, CodingKey {
            case title, line, missed, link
            case dealId = "deal_id"
        }
    }

    public struct Decision: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
        public let link: String
    }

    public let title: String
    public let range: String
    public let rows: [Row]
    public let decide: [Decision]
}

/// What Taken care of adds for people with the switch. One part that can't be read leaves the others alone.
public struct LearningBlock: Decodable, Sendable, Hashable {
    public let again: LearningAgain?
    public let suggestion: LearningSuggestion?
    public let week: LearningWeek?

    private enum CodingKeys: String, CodingKey {
        case again, suggestion, week
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        again = try? container.decodeIfPresent(LearningAgain.self, forKey: .again)
        suggestion = try? container.decodeIfPresent(LearningSuggestion.self, forKey: .suggestion)
        week = try? container.decodeIfPresent(LearningWeek.self, forKey: .week)
    }

    public var isEmpty: Bool {
        again == nil && suggestion == nil && week == nil
    }
}

/// `GET /api/ai/learning/preferences/:id`: one remembered preference.
public struct LearningPreferenceResponse: Decodable, Sendable, Hashable {
    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
        public let note: String?
    }

    public struct Use: Decodable, Sendable, Hashable, Identifiable {
        public let dealId: String
        public let title: String
        public let line: String?
        public let link: String?

        public var id: String {
            dealId
        }

        private enum CodingKeys: String, CodingKey {
            case title, line, link
            case dealId = "deal_id"
        }
    }

    public struct Uses: Decodable, Sendable, Hashable {
        /// "Used in one search".
        public let title: String
        public let rows: [Use]
    }

    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public let value: String
        public let label: String
        public let chosen: Bool

        public var id: String {
            value
        }
    }

    public struct Edit: Decodable, Sendable, Hashable {
        public let title: String
        public let choices: [Choice]
    }

    public struct Action: Decodable, Sendable, Hashable {
        /// `forget`, `edit` or `keep`.
        public let kind: String
        public let label: String
    }

    public let id: String
    public let title: String
    /// `in_use`, or `held` while its source is off.
    public let state: String
    public let why: Words
    public let rememberedLine: String
    public let usedIn: Uses
    public let forget: Words
    /// Nil: it is forgotten, not changed.
    public let edit: Edit?
    public let actions: [Action]
    public let touched: [LearningTouched]?

    public var isHeld: Bool {
        state == "held"
    }

    public func label(_ kind: String) -> String? {
        actions.first { $0.kind == kind }?.label
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, state, why, forget, edit, actions, touched
        case rememberedLine = "remembered_line"
        case usedIn = "used_in"
    }
}

/// What a sheet says beside a field that a preference filled in or decides.
public struct LearningUse: Decodable, Sendable, Hashable, Identifiable {
    public let memoryId: String
    public let field: String
    public let title: String
    public let line: String

    public var id: String {
        "\(memoryId) \(field)"
    }

    private enum CodingKeys: String, CodingKey {
        case field, title, line
        case memoryId = "memory_id"
    }
}

/// "Ticked from what you let me remember.", at a row of a task.
public struct LearningTicked: Decodable, Sendable, Hashable {
    public let memoryId: String
    public let line: String

    private enum CodingKeys: String, CodingKey {
        case line
        case memoryId = "memory_id"
    }
}

/// What forgetting changed.
public struct LearningForgotResponse: Decodable, Sendable, Hashable {
    public let touched: [LearningTouched]?
}
