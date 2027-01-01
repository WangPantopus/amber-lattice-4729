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
        let hostID: String?
        let at = Date()
    }

    struct Selection {
        let time: Date
        let minutes: Int?
        let hostID: String?
        let expired: Bool
    }

    private static var asked: Asked?

    private struct PreferredDay {
        let day: String
        let service: String
        let at = Date()
    }

    private static var preferred: PreferredDay?

    /// A date is a calendar hint, never a time or permission to reserve one.
    static func prefer(_ day: String, slug: String, eventTypeSlug: String) {
        asked = nil
        preferred = PreferredDay(day: day, service: "\(slug)/\(eventTypeSlug)")
    }

    static func takeDay(slug: String, eventTypeSlug: String) -> String? {
        guard let preferred, preferred.service == "\(slug)/\(eventTypeSlug)" else { return nil }
        self.preferred = nil
        return (0..<60).contains(Date().timeIntervalSince(preferred.at)) ? preferred.day : nil
    }

    /// Interpret the calendar date in the business's zone. Calendar may otherwise roll
    /// an impossible day forward into another month, or even skip a day at a zone change.
    static func businessDay(_ day: String?, zone: String) -> Date? {
        guard let day, day.wholeMatch(of: #/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/#) != nil,
              let timeZone = TimeZone(identifier: zone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = day.split(separator: "-").compactMap { Int($0) }
        let today = calendar.startOfDay(for: Date())
        guard parts.count == 3,
              let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)),
              calendar.component(.year, from: date) == parts[0],
              calendar.component(.month, from: date) == parts[1],
              calendar.component(.day, from: date) == parts[2],
              let distance = calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: date)).day,
              (0...730).contains(distance) else { return nil }
        return calendar.startOfDay(for: date)
    }

    /// A waitlist link also names the offered length. Never turn an invalid length into a default appointment.
    static func want(_ time: Date, slug: String, eventTypeSlug: String, minutes: Int? = nil, hostID: String? = nil) {
        preferred = nil
        asked = Asked(time: time, service: "\(slug)/\(eventTypeSlug)", minutes: minutes, hostID: hostID)
    }

    /// Only a legacy time suggestion can age out into a normal calendar.
    static func take(slug: String, eventTypeSlug: String) -> Selection? {
        guard let asked, asked.service == "\(slug)/\(eventTypeSlug)" else { return nil }
        self.asked = nil
        let age = Date().timeIntervalSince(asked.at)
        let fresh = age >= 0 && age < 60
        guard let minutes = asked.minutes else {
            if let hostID = asked.hostID {
                return Selection(time: asked.time, minutes: nil, hostID: hostID, expired: true)
            }
            return fresh ? Selection(time: asked.time, minutes: nil, hostID: nil, expired: false) : nil
        }
        let invalidHost = asked.hostID.map { UUID(uuidString: $0) == nil } ?? false
        return Selection(
            time: asked.time,
            minutes: minutes,
            hostID: asked.hostID?.lowercased(),
            expired: !fresh || invalidHost || !(5...1440).contains(minutes)
        )
    }

    /// Older servers may fall back to the default duration. Never substitute it, another
    /// service or another provider while the customer chooses an opening.
    static func offered(
        _ response: PublicSlotsResponse,
        minutes: Int?,
        slug: String,
        eventID: String?,
        hostID: String?
    ) -> (slots: [SlotDTO], host: BookingHostDTO?)? {
        guard let minutes else { return (response.slots, nil) }
        guard response.eventType.offers(minutes: minutes), response.eventType.slug == slug,
              eventID == nil || eventID == response.eventType.id else { return nil }
        var selected: BookingHostDTO?
        if let hostID {
            let matches = response.hosts?.filter { $0.id == hostID }
            guard matches?.count == 1, let host = matches?.first,
                  !host.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            selected = host
        }
        let slots = response.slots.filter { slot in
            guard let start = SchedulingTime.parseUTC(slot.start), let end = SchedulingTime.parseUTC(slot.end) else { return false }
            return start > Date() && end.timeIntervalSince(start) == TimeInterval(minutes * 60)
        }
        return (slots, selected)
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
