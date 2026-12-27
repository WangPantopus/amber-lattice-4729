//
//  BookingNewTimeDTOs.swift
//  Pantopus
//
//  Another time a business suggested for a booking (`docs/product/autopilot-v2/14-ordering-contract.md`, section 9), with
//  the server's words and the two answers.
//

import Foundation

public struct BookingNewTimeDTO: Decodable, Sendable, Hashable {
    public struct Action: Decodable, Sendable, Hashable {
        /// `booking_new_time_yes` or `booking_new_time_no`.
        public let kind: String
        /// "Take Monday", "Keep Thursday".
        public let label: String
    }

    /// "Gutter cleaning, new time".
    public let title: String
    /// "Monday, March 8 at 10:00 AM".
    public let line: String
    public let facts: [String]
    /// "If you do nothing, it stays on Thursday."
    public let nothingLine: String?
    /// The answer counts for this time only.
    public let startAt: String
    public let actions: [Action]

    public var yes: Action? {
        actions.first { $0.kind == "booking_new_time_yes" }
    }

    public var no: Action? {
        actions.first { $0.kind == "booking_new_time_no" }
    }

    private enum CodingKeys: String, CodingKey {
        case title, line, facts, actions
        case nothingLine = "nothing_line"
        case startAt = "start_at"
    }
}

/// `POST /api/scheduling/my-bookings/:bookingId/new-time`.
public struct BookingNewTimeBody: Encodable, Sendable {
    public let startAt: String
    public let accept: Bool

    public init(startAt: String, accept: Bool) {
        self.startAt = startAt
        self.accept = accept
    }

    private enum CodingKeys: String, CodingKey {
        case accept
        case startAt = "start_at"
    }
}
