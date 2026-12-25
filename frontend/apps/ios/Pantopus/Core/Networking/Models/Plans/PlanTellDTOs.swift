//
//  PlanTellDTOs.swift
//  Pantopus
//
//  Telling a plan's group (`docs/product/autopilot-v2/15-friends-and-plans-contract.md`, section 4). Every word is the
//  server's; the message itself goes out as an ordinary message in the plan's chat.
//

import Foundation

/// What the group is told about: the forecast, or a table that fell through.
public struct PlanTellAsk: Hashable, Sendable, Identifiable {
    public let planId: String
    /// `weather` or `table`.
    public let about: String
    /// Which table.
    public var requestId: String?

    public var id: String {
        [planId, about, requestId ?? ""].joined(separator: "|")
    }
}

/// `GET /api/plans/:id/tell`: it sends nothing.
public struct PlanTellDTO: Decodable, Sendable, Hashable {
    public struct GoesTo: Decodable, Sendable, Hashable {
        public let count: Int
        public let line: String
        public let names: String?
    }

    public struct Line: Decodable, Sendable, Hashable {
        public let line: String
    }

    public struct Action: Decodable, Sendable, Hashable {
        /// `plan_tell` or `plan_change`; another one is left out.
        public let kind: String
        public let label: String
        public let planId: String?
        /// With `plan_tell`: the plan's chat, and the id that makes a second tap the same message.
        public let roomId: String?
        public let clientMessageId: String?
        /// With `plan_change`: the time to fill in, or that it opens at its places.
        public let startsAt: String?
        public let place: Bool?

        private enum CodingKeys: String, CodingKey {
            case kind, label, place
            case planId = "plan_id"
            case roomId = "room_id"
            case clientMessageId = "client_message_id"
            case startsAt = "starts_at"
        }
    }

    /// They were told of this already: "You told them at 10:38 PM".
    public let told: Line?
    public let title: String
    public let line: String?
    /// The message, which the host can change. Empty where there is no forecast to speak of: then the words are the host's.
    public let text: String
    public let goesTo: GoesTo?
    /// Friends who answered without an account.
    public let notReached: Line?
    public let nothingLine: String?
    public let betterTime: Line?
    public let actions: [Action]

    private enum CodingKeys: String, CodingKey {
        case told, title, line, text, actions
        case goesTo = "goes_to"
        case notReached = "not_reached"
        case nothingLine = "nothing_line"
        case betterTime = "better_time"
    }

    /// The button that sends, while somebody is in the chat.
    var send: Action? {
        actions.first { $0.kind == "plan_tell" && $0.roomId != nil && $0.clientMessageId != nil }
    }

    var change: Action? {
        actions.first { $0.kind == "plan_change" }
    }
}
