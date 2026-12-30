//
//  PickupSlotsDTOs.swift
//  Pantopus
//
//  Ordering now and picking up later (Phase C1): the times a business offers, and how its team sets them. The times
//  and their words are the server's, in the business's own time zone.
//

import Foundation

/// One time to pick up.
public struct PickupSlotDTO: Decodable, Sendable, Hashable, Identifiable {
    public let startAt: String
    public let endAt: String
    /// "9:00 AM – 9:15 AM".
    public let label: String
    /// False once as many orders as the business takes are in it.
    public let available: Bool

    public var id: String {
        startAt
    }

    private enum CodingKeys: String, CodingKey {
        case label, available
        case startAt = "start_at"
        case endAt = "end_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        startAt = try c.decode(String.self, forKey: .startAt)
        endAt = try c.decode(String.self, forKey: .endAt)
        label = try c.decode(String.self, forKey: .label)
        available = c.lenient(Bool.self, forKey: .available) ?? true
    }

    private init(startAt: String, endAt: String, label: String, available: Bool) {
        self.startAt = startAt
        self.endAt = endAt
        self.label = label
        self.available = available
    }

    /// The same time, taken: an order for it was just refused as full.
    public var full: PickupSlotDTO {
        PickupSlotDTO(startAt: startAt, endAt: endAt, label: label, available: false)
    }
}

public struct PickupDayDTO: Decodable, Sendable, Hashable, Identifiable {
    /// "2026-12-20", where the business is.
    public let date: String
    /// "Tomorrow · Sun Dec 20".
    public let label: String
    public let slots: [PickupSlotDTO]

    public var id: String {
        date
    }

    private enum CodingKeys: String, CodingKey {
        case date, label, slots
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        date = try c.decode(String.self, forKey: .date)
        label = c.lenient(String.self, forKey: .label) ?? date
        slots = c.lossyList(PickupSlotDTO.self, forKey: .slots)
    }

    private init(date: String, label: String, slots: [PickupSlotDTO]) {
        self.date = date
        self.label = label
        self.slots = slots
    }

    /// The same day with these times.
    public func with(_ slots: [PickupSlotDTO]) -> PickupDayDTO {
        PickupDayDTO(date: date, label: label, slots: slots)
    }
}

/// `GET /api/businesses/:id/pickup-slots`. A day without a time isn't in it.
public struct PickupSlotsResponse: Decodable, Sendable, Hashable {
    public let timezone: String?
    public let days: [PickupDayDTO]

    private enum CodingKeys: String, CodingKey {
        case timezone, days
        case window = "pickup_window"
        case enabled = "scheduled_pickup_enabled"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        timezone = c.lenient(String.self, forKey: .timezone)
        // A batch has times of its own, also at a shop that takes no other orders for later.
        let offered = (try? c.decodeNil(forKey: .window)) == false || (c.lenient(Bool.self, forKey: .enabled) ?? false)
        days = offered ? c.lossyList(PickupDayDTO.self, forKey: .days).filter { !$0.slots.isEmpty } : []
    }
}

/// How a business lets people order for later, as its team sets it.
public struct ScheduledPickupSettings: Sendable, Hashable {
    public var isOn: Bool
    /// How many days ahead, 1 to 14.
    public var maxDays: Int
    /// The least time between ordering and picking up.
    public var leadMinutes: Int
    /// How long each time is: 15, 30 or 60 minutes.
    public var slotMinutes: Int
    /// The most orders in one time; nil for no limit.
    public var mostPerSlot: Int?

    enum CodingKeys: String, CodingKey {
        case isOn = "scheduled_pickup_enabled"
        case maxDays = "max_schedule_days"
        case leadMinutes = "min_schedule_lead_minutes"
        case slotMinutes = "slot_interval_minutes"
        case mostPerSlot = "max_orders_per_slot"
    }

    /// Nil from a server that has no scheduled pickup: its settings aren't drawn.
    init?(_ c: KeyedDecodingContainer<CodingKeys>) {
        guard let isOn = c.lenient(Bool.self, forKey: .isOn) else { return nil }
        self.isOn = isOn
        maxDays = c.lenient(Int.self, forKey: .maxDays) ?? 7
        leadMinutes = c.lenient(Int.self, forKey: .leadMinutes) ?? 60
        slotMinutes = c.lenient(Int.self, forKey: .slotMinutes) ?? 15
        mostPerSlot = c.lenient(Int.self, forKey: .mostPerSlot)
    }

    /// What changed from `old`, and nothing else; no limit is sent as `null`.
    func encodeChanges(from old: ScheduledPickupSettings, to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if isOn != old.isOn { try c.encode(isOn, forKey: .isOn) }
        if maxDays != old.maxDays { try c.encode(maxDays, forKey: .maxDays) }
        if leadMinutes != old.leadMinutes { try c.encode(leadMinutes, forKey: .leadMinutes) }
        if slotMinutes != old.slotMinutes { try c.encode(slotMinutes, forKey: .slotMinutes) }
        if mostPerSlot != old.mostPerSlot {
            if let mostPerSlot { try c.encode(mostPerSlot, forKey: .mostPerSlot) } else { try c.encodeNil(forKey: .mostPerSlot) }
        }
    }
}
