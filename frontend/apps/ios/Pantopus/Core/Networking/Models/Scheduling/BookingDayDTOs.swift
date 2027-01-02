//
//  BookingDayDTOs.swift
//  Pantopus
//
//  A day whose visits can't happen: a business's visits of that day, a new time for each, and what its customers answered.
//

import Foundation

/// The last new time a business suggested for a visit, and what became of it. Until a yes, the old time stands.
public struct AskedNewTimeDTO: Decodable, Sendable, Hashable {
    /// `asked`, `not_told`, `agreed`, `moved`, `kept`, `taken`, `unanswered` or `canceled`.
    public let state: String
    public let from: String
    public let to: String
}

/// One visit of a day, for whoever runs the business's bookings.
public struct DayVisitDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// When it is, or was, that day.
    public let dayStartAt: String
    public let name: String?
    public let phone: String?
    public let serviceName: String?
    public let priceText: String?
    public let status: String
    public let startAt: String
    public let endAt: String
    public let hostUserId: String?
    public let asked: AskedNewTimeDTO?
    /// Its customer can be asked about another time.
    public let canAsk: Bool

    private enum CodingKeys: String, CodingKey {
        case id, name, phone, status, asked
        case dayStartAt = "day_start_at"
        case serviceName = "service_name"
        case priceText = "price_text"
        case startAt = "start_at"
        case endAt = "end_at"
        case hostUserId = "host_user_id"
        case canAsk = "can_ask"
    }
}

public struct BookingDayResponse: Decodable, Sendable {
    public let visits: [DayVisitDTO]
}

/// A new time for one of several visits, or why it has none.
public struct SuggestedTimeDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let startAt: String
    public let newStartAt: String?
    public let newEndAt: String?
    public let reason: String?
    /// Another one can still be picked for it.
    public let canAsk: Bool

    private enum CodingKeys: String, CodingKey {
        case id, reason
        case startAt = "start_at"
        case newStartAt = "new_start_at"
        case newEndAt = "new_end_at"
        case canAsk = "can_ask"
    }
}

public struct NewTimesResponse: Decodable, Sendable {
    public let visits: [SuggestedTimeDTO]
}

/// A visit as it was on the screen. Nobody having it goes out as null: the server asks for the key.
public struct ShownVisit: Encodable, Sendable {
    /// Left out where the address already names the visit.
    public var id: String?
    public let startAt: String
    public let hostUserId: String?

    public init(id: String? = nil, startAt: String, hostUserId: String?) {
        self.id = id
        self.startAt = startAt
        self.hostUserId = hostUserId
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case startAt = "start_at"
        case hostUserId = "host_user_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encode(startAt, forKey: .startAt)
        try container.encode(hostUserId, forKey: .hostUserId)
    }
}

/// `POST /bookings/new-times`: the day, and up to 30 of its visits.
public struct NewTimesRequest: Encodable, Sendable {
    public let date: String
    public let tz: String
    public let visits: [ShownVisit]

    public init(date: String, tz: String, visits: [ShownVisit]) {
        self.date = date
        self.tz = tz
        self.visits = visits
    }
}

/// `POST /bookings/:id/propose-reschedule`, with the visit as it was on the screen.
public struct AskNewTimeRequest: Encodable, Sendable {
    public let startAt: String
    public let reviewed: ShownVisit

    public init(startAt: String, reviewed: ShownVisit) {
        self.startAt = startAt
        self.reviewed = reviewed
    }

    private enum CodingKeys: String, CodingKey {
        case reviewed
        case startAt = "start_at"
    }
}
