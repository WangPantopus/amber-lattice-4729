//
//  BookingSlotAsk.swift
//  Pantopus
//
//  The time a booking link asked for (`/book/:slug/:service?slot=…`, Phase C1), kept until that service's times are
//  read. Asked once, within a minute.
//

import Foundation

@MainActor
enum BookingSlotAsk {
    private struct Asked {
        let time: Date
        let service: String
        let minutes: Int?
        let at = Date()
    }

    struct Selection {
        let time: Date
        let minutes: Int?
        let expired: Bool
    }

    private static var asked: Asked?

    /// A waitlist link also names the offered length. Never turn an invalid length into a default appointment.
    static func want(_ time: Date, slug: String, eventTypeSlug: String, minutes: Int? = nil) {
        asked = Asked(time: time, service: "\(slug)/\(eventTypeSlug)", minutes: minutes)
    }

    /// Only a legacy time suggestion can age out into a normal calendar.
    static func take(slug: String, eventTypeSlug: String) -> Selection? {
        guard let asked, asked.service == "\(slug)/\(eventTypeSlug)" else { return nil }
        self.asked = nil
        let age = Date().timeIntervalSince(asked.at)
        let fresh = age >= 0 && age < 60
        guard let minutes = asked.minutes else {
            return fresh ? Selection(time: asked.time, minutes: nil, expired: false) : nil
        }
        return Selection(time: asked.time, minutes: minutes, expired: !fresh || !(5...1440).contains(minutes))
    }

    /// Older servers may fall back to the default duration. Never substitute it, another
    /// service or another provider while the customer chooses an opening.
    static func offered(
        _ response: PublicSlotsResponse,
        minutes: Int?,
        slug: String,
        eventID: String?,
        host: BookingHostDTO?
    ) -> [SlotDTO]? {
        guard let minutes else { return response.slots }
        guard response.eventType.offers(minutes: minutes), response.eventType.slug == slug,
              eventID == nil || eventID == response.eventType.id else { return nil }
        if let host, response.hosts?.contains(where: { $0.id == host.id }) != true { return nil }
        return response.slots.filter { slot in
            guard let start = SchedulingTime.parseUTC(slot.start), let end = SchedulingTime.parseUTC(slot.end) else { return false }
            return end.timeIntervalSince(start) == TimeInterval(minutes * 60)
        }
    }
}

extension OneOffBooking {
    /// The invitation can offer a different length per time. Never substitute today's service default.
    static func selectedService(_ event: PublicEventTypeView, for slot: SlotDTO) -> PublicEventTypeView? {
        guard let start = SchedulingTime.parseUTC(slot.start), let end = SchedulingTime.parseUTC(slot.end),
              let minutes = Int(exactly: end.timeIntervalSince(start) / 60), (5...1440).contains(minutes) else { return nil }
        if let durations = event.durations {
            guard durations.contains(minutes) else { return nil }
        } else if let only = event.defaultDuration, only != minutes {
            return nil
        }
        var selected = event
        selected.selectedDuration = minutes
        return selected
    }
}
