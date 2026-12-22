//
//  LiveCardDTOs.swift
//  Pantopus
//
//  A live card (a pickup order's or a task's, on the Lock Screen) as the server says it now.
//

import Foundation

/// What a card is about.
public enum LiveCardKind: String, Codable, Sendable {
    case order
    case task
}

/// Where the order or the task stands, in the shape its card draws (`State` is the card's `ContentState`).
public struct LiveCardDTO<State: Decodable & Hashable & Sendable>: Decodable, Hashable, Sendable {
    /// Nothing more will come: `state` is the card's last word, or nil when it just goes.
    public let over: Bool
    /// With no word by then, the card says it may be out of date.
    public let staleAt: Date?
    public let state: State?

    private enum CodingKeys: String, CodingKey {
        case over, state
        case staleAt = "stale_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        over = try c.decode(Bool.self, forKey: .over)
        staleAt = MomentTime.parse(c.lenient(String.self, forKey: .staleAt))
        state = try c.decodeIfPresent(State.self, forKey: .state)
    }
}

/// `{ card }` from `PUT /api/notifications/live-cards`.
public struct LiveCardResponse<State: Decodable & Hashable & Sendable>: Decodable, Sendable {
    public let card: LiveCardDTO<State>
}

/// Which card on this phone; `token` and `platform` when it is put up.
public struct LiveCardBody: Encodable, Sendable {
    let kind: LiveCardKind
    let subjectId: String
    var token: String?
    var platform: String?

    private enum CodingKeys: String, CodingKey {
        case kind, token, platform
        case subjectId = "subject_id"
    }
}
