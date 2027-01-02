//
//  MyDayDTOs.swift
//  Pantopus
//
//  `GET /api/scheduling/my-day`: the signed-in person's own day at one business. A visit has its service, never whose
//  home it is; busy time has no reason.
//

import Foundation

public struct MyDayDTO: Decodable, Sendable, Hashable {
    /// The local day that was asked for, `YYYY-MM-DD`, and the time zone it was asked in.
    public let date: String
    public let timezone: String
    public let visits: [MyDayVisitDTO]
    public let busy: [MyDayIntervalDTO]
}

public struct MyDayVisitDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let serviceName: String?
    public let startAt: String
    public let endAt: String
    /// Only on the one visit asked for, until it ends.
    public let whereText: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case serviceName = "service_name"
        case startAt = "start_at"
        case endAt = "end_at"
        case whereText = "where_text"
    }
}

public struct MyDayIntervalDTO: Decodable, Sendable, Hashable {
    public let startAt: String
    public let endAt: String

    private enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case endAt = "end_at"
    }
}
