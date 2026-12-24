//
//  HomeAwayDTOs.swift
//  Pantopus
//
//  `GET /api/ai/away` (`docs/product/autopilot-v2/16-home-while-away-contract.md`, section 4): what falls at home in the days
//  somebody gave in Mail, who has it, and what nobody has yet. Theirs alone: it is never kept on the device, never in a
//  link, and never given to the assistant.
//

import Foundation

public struct HomeAwayDTO: Decodable, Sendable, Hashable {
    public struct Person: Decodable, Sendable, Hashable, Identifiable {
        public let userId: String
        public let name: String
        /// Exactly what they get. Without it nothing can be sent.
        public let says: String?
        /// What else to know before asking.
        public let line: String?

        public var id: String {
            userId
        }

        private enum CodingKeys: String, CodingKey {
            case name, says, line
            case userId = "user_id"
        }
    }

    public struct Action: Decodable, Sendable, Hashable {
        public enum Kind: String, Sendable {
            case ask = "away_ask"
            case give = "task_give"
            case hide = "away_hide"
            case show = "away_show"
            case takeBack = "take_back_ask"
            case open
        }

        public let kind: String
        public let label: String
        public let link: String?
        public let people: [Person]?
        public let homeId: String?
        public let taskId: String?
        public let messageId: String?
        /// Said before it opens.
        public let note: String?

        /// Nil for one this app doesn't know, or that lacks what it is sent with: it is left out.
        public var known: Kind? {
            guard let kind = Kind(rawValue: kind) else { return nil }
            let isWhole = switch kind {
            case .ask: people?.isEmpty == false
            case .give: people?.isEmpty == false && homeId != nil && taskId != nil
            case .takeBack: messageId != nil
            case .open: link != nil
            case .hide, .show: true
            }
            return isWhole ? kind : nil
        }

        private enum CodingKeys: String, CodingKey {
            case kind, label, link, people, note
            case homeId = "home_id"
            case taskId = "task_id"
            case messageId = "message_id"
        }
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        /// `bins` or `task`.
        public let kind: String
        public let title: String
        public let day: String
        public let who: String
        /// `covered`, `waiting`, `open` or `hidden`.
        public let state: String
        public let actions: [Action]

        public var buttons: [Action] {
            actions.filter { $0.known != nil }
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            kind = try c.decode(String.self, forKey: .kind)
            title = try c.decode(String.self, forKey: .title)
            day = try c.decode(String.self, forKey: .day)
            who = try c.decode(String.self, forKey: .who)
            state = try c.decode(String.self, forKey: .state)
            actions = try c.decodeIfPresent([Action].self, forKey: .actions) ?? []
        }

        private enum CodingKeys: String, CodingKey {
            case id, kind, title, day, who, state, actions
        }
    }

    public struct Plan: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
        public let link: String?
    }

    /// What was paused from here for a trip that is over.
    public struct TurnOn: Decodable, Sendable, Hashable {
        /// The trip they were paused for, which may not be the one the page is about.
        public let id: String?
        public let title: String
        public let rows: [AITakenCareRowDTO]
    }

    public struct Alone: Decodable, Sendable, Hashable {
        public let line: String
        public let label: String
        public let link: String
    }

    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    /// `none` (no dates), `ahead` or `away`.
    public let state: String
    /// Sent back with every tap.
    public let id: String?
    public let title: String
    public let line: String?
    public let rows: [Row]
    public let askedLine: String?
    public let mailLine: String?
    public let plans: [Plan]
    public let goesOn: [AITakenCareRowDTO]
    public let turnOn: TurnOn?
    public let nothingLine: String?
    /// Nobody else lives there on Pantopus.
    public let alone: Alone?
    /// A part couldn't be read.
    public let problem: Words?
    public let actions: [Action]

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(String.self, forKey: .state)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        line = try c.decodeIfPresent(String.self, forKey: .line)
        rows = try c.decodeIfPresent([Row].self, forKey: .rows) ?? []
        askedLine = try c.decodeIfPresent(String.self, forKey: .askedLine)
        mailLine = try c.decodeIfPresent(String.self, forKey: .mailLine)
        plans = try c.decodeIfPresent([Plan].self, forKey: .plans) ?? []
        goesOn = try c.decodeIfPresent([AITakenCareRowDTO].self, forKey: .goesOn) ?? []
        turnOn = try c.decodeIfPresent(TurnOn.self, forKey: .turnOn)
        nothingLine = try c.decodeIfPresent(String.self, forKey: .nothingLine)
        alone = try c.decodeIfPresent(Alone.self, forKey: .alone)
        problem = try c.decodeIfPresent(Words.self, forKey: .problem)
        actions = try c.decodeIfPresent([Action].self, forKey: .actions) ?? []
    }

    private enum CodingKeys: String, CodingKey {
        case state, id, title, line, rows, plans, alone, problem, actions
        case askedLine = "asked_line"
        case mailLine = "mail_line"
        case goesOn = "goes_on"
        case turnOn = "turn_on"
        case nothingLine = "nothing_line"
    }
}
