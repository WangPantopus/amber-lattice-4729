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

    private static var asked: Asked?

    /// A waitlist link also names the offered length. Never turn an invalid length into a default appointment.
    static func want(_ time: Date, slug: String, eventTypeSlug: String, minutes: Int? = nil) {
        if let minutes, !(5...1440).contains(minutes) {
            asked = nil
            return
        }
        asked = Asked(time: time, service: "\(slug)/\(eventTypeSlug)", minutes: minutes)
    }

    static func take(slug: String, eventTypeSlug: String) -> (time: Date, minutes: Int?)? {
        guard let asked, asked.service == "\(slug)/\(eventTypeSlug)" else { return nil }
        self.asked = nil
        return Date().timeIntervalSince(asked.at) < 60 ? (asked.time, asked.minutes) : nil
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
