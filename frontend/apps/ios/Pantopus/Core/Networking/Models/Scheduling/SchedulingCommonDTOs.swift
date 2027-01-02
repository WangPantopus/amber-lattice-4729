//
//  SchedulingCommonDTOs.swift
//  Pantopus
//
//  Primitives shared across the Calendarly DTO files: the tz-aware booking
//  slot and the `{ ok: true }` envelope. Defined once here so the public
//  booking flow, host reschedule, and find-a-time surfaces all decode the same
//  slot shape. Every DTO uses explicit `CodingKeys` only where the JSON key
//  differs from the property (APIClient does NOT apply convertFromSnakeCase).
//

import Foundation

/// One bookable slot. Public booking slots are `{ start, end, startLocal }`;
/// host reschedule / find-a-time / who's-free slots add `eligibleHosts` (the
/// member ids that can take this slot). Keys are camelCase in the JSON.
public struct SlotDTO: Decodable, Sendable, Hashable {
    /// ISO-8601 UTC start.
    public let start: String
    /// ISO-8601 UTC end.
    public let end: String
    /// Local ISO rendered in the requested `tz`. Always present on slot reads.
    public let startLocal: String?
    /// Member ids eligible for this slot — host/find-a-time reads only; absent
    /// (nil) on the public invitee slot reads.
    public let eligibleHosts: [String]?
    /// Who of the service's `hosts` is free then; only where a service is shared out among people a customer can pick.
    public let hostIds: [String]?

    private enum CodingKeys: String, CodingKey {
        case start, end, startLocal, eligibleHosts
        case hostIds = "host_ids"
    }

    public init(
        start: String,
        end: String,
        startLocal: String? = nil,
        eligibleHosts: [String]? = nil,
        hostIds: [String]? = nil
    ) {
        self.start = start
        self.end = end
        self.startLocal = startLocal
        self.eligibleHosts = eligibleHosts
        self.hostIds = hostIds
    }
}

/// Envelope for the many scheduling endpoints that return `{ ok: true }`.
public struct SchedulingOkResponse: Decodable, Sendable, Hashable {
    public let ok: Bool

    public init(ok: Bool) {
        self.ok = ok
    }
}

/// Envelope for `{ slots: [SlotDTO] }` reads (host available-slots,
/// manage-token available-slots, find-a-time).
public struct SlotsResponse: Decodable, Sendable, Hashable {
    public let slots: [SlotDTO]

    public init(slots: [SlotDTO]) {
        self.slots = slots
    }
}

/// The time and the person a booking showed when its change was decided. Once it has another, the server answers 409
/// `BOOKING_CHANGED` and changes nothing.
public struct ReviewedBooking: Encodable, Sendable, Equatable {
    let startAt: String
    let hostUserId: String?

    /// Nil for a booking that came without its time: the server is asked as before.
    init?(_ booking: BookingDTO) {
        guard let startAt = booking.startAt else { return nil }
        self.startAt = startAt
        hostUserId = booking.hostUserId
    }

    enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case hostUserId = "host_user_id"
    }

    /// Nobody is said as null: left out, the server wouldn't compare it.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(startAt, forKey: .startAt)
        try container.encode(hostUserId, forKey: .hostUserId)
    }
}
