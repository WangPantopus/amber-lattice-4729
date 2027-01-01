//
//  AIWeekDTOs.swift
//  Pantopus
//
//  "Your week" (`docs/product/autopilot-v2/12-your-week-contract.md`, sections 5 and 6): jobs for the house, then what
//  sends a message, one question at a time. Every row, reason and word is the server's; the app shows them. Route
//  `backend/routes/week.js`.
//

import Foundation

public struct WeekDTO: Decodable, Sendable, Hashable {
    /// `ready`, `thin`, `early`, `over`, `paused` or `set`.
    public let state: String
    /// Sent back with every action.
    public let id: String?
    public let title: String
    /// "March 1 to 7".
    public let line: String?
    /// From then on it isn't shown, even from a saved copy.
    public let closesAt: String?
    /// Seven, Monday first.
    public let days: [Day]
    public var house: House?
    /// Up to three, in the order to ask them.
    public var questions: [Question]
    public let questionsLine: String?
    /// Something is missing from a page that is otherwise right.
    public let problem: Words?
    /// The page's words where there is nothing to do.
    public let end: Words?
    /// Who was asked in this week and hasn't answered yet; nil from a server that doesn't say.
    public let asked: [Asked]?

    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    /// "Sam has been asked", until Sam has answered.
    public struct Asked: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        public let line: String?
        public let link: String?
    }

    public struct Day: Decodable, Sendable, Hashable, Identifiable {
        public struct Thing: Decodable, Sendable, Hashable {
            public let title: String
            public let line: String?
            public let link: String?
        }

        public let date: String
        public let label: String
        /// Nil when there is no forecast.
        public let high: Int?
        public let condition: String?
        public let has: [Thing]

        public var id: String {
            date
        }
    }

    public struct House: Decodable, Sendable, Hashable {
        public let title: String
        public let rows: [Row]
        /// "Sam will see these too." Nil for someone who lives alone.
        public let seenBy: String?
        public var added: Added?

        private enum CodingKeys: String, CodingKey {
            case title, rows, added
            case seenBy = "seen_by"
        }
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        public let reason: String
        public let date: String
        public let label: String
        public let high: Int?
        /// How it starts.
        public let ticked: Bool
        /// `open`, `added`, `on_list` or `left_out`. Only an open one can be ticked.
        public let state: String
        /// "Already on the list", "Already done".
        public let note: String?

        public var isOpen: Bool {
            state == "open"
        }
    }

    public struct Added: Decodable, Sendable, Hashable {
        /// Nil when none could be added.
        public let id: String?
        /// "3 added for the house". Nil when none worked.
        public let line: String?
        public let seenLine: String?
        public let canUndo: Bool
        public let problem: String?

        private enum CodingKeys: String, CodingKey {
            case id, line, problem
            case seenLine = "seen_line"
            case canUndo = "can_undo"
        }
    }

    public struct Question: Decodable, Sendable, Hashable, Identifiable {
        public struct Message: Decodable, Sendable, Hashable {
            /// "Sam gets:".
            public let label: String
            public let text: String
        }

        public struct Person: Decodable, Sendable, Hashable, Identifiable {
            public let userId: String
            public let name: String
            public let pictureURL: String?

            public var id: String {
                userId
            }

            private enum CodingKeys: String, CodingKey {
                case name
                case userId = "user_id"
                case pictureURL = "picture_url"
            }
        }

        public struct Action: Decodable, Sendable, Hashable {
            public enum Kind: String, Sendable {
                case acceptRequests = "plan_requests_accept"
                case declineRequests = "plan_requests_decline"
                case ask = "week_ask"
                case mine = "week_mine"
                case open
            }

            public let kind: String
            public let label: String
            public let style: String?
            public let link: String?
            public let planId: String?
            public let requestIds: [String]?

            /// Nil for one this app doesn't know, or that lacks what it is sent with.
            public var known: Kind? {
                guard let kind = Kind(rawValue: kind) else { return nil }
                return switch kind {
                case .open: link == nil ? nil : kind
                case .acceptRequests, .declineRequests: planId == nil || requestIds?.isEmpty != false ? nil : kind
                case .ask, .mine: kind
                }
            }

            private enum CodingKeys: String, CodingKey {
                case kind, label, style, link
                case planId = "plan_id"
                case requestIds = "request_ids"
            }
        }

        public let id: String
        /// `plan_request` or `ask_home`.
        public let type: String
        public let title: String
        /// Only the person sees it: why they would ask never leaves this screen.
        public let line: String?
        public let message: Message?
        /// Whom to ask, the first chosen; or who asks, for their pictures.
        public let people: [Person]
        public let actions: [Action]

        public var asksHome: Bool {
            type == "ask_home"
        }
    }

    fileprivate enum CodingKeys: String, CodingKey {
        case state, id, title, line, days, house, questions, problem, end, asked
        case closesAt = "closes_at"
        case questionsLine = "questions_line"
    }
}

public extension WeekDTO {
    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        state = try container.decode(String.self, forKey: .state)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        title = try container.decodeIfPresent(String.self, forKey: .title) ?? "Your week"
        line = try container.decodeIfPresent(String.self, forKey: .line)
        closesAt = try container.decodeIfPresent(String.self, forKey: .closesAt)
        days = try container.decodeIfPresent([Day].self, forKey: .days) ?? []
        house = try container.decodeIfPresent(House.self, forKey: .house)
        questions = try container.decodeIfPresent([Question].self, forKey: .questions) ?? []
        questionsLine = try container.decodeIfPresent(String.self, forKey: .questionsLine)
        problem = try container.decodeIfPresent(Words.self, forKey: .problem)
        end = try container.decodeIfPresent(Words.self, forKey: .end)
        asked = try? container.decodeIfPresent([Asked].self, forKey: .asked)
    }
}
