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
        let at = Date()
    }

    private static var asked: Asked?

    static func want(_ time: Date, slug: String, eventTypeSlug: String) {
        asked = Asked(time: time, service: "\(slug)/\(eventTypeSlug)")
    }

    static func take(slug: String, eventTypeSlug: String) -> Date? {
        guard let asked, asked.service == "\(slug)/\(eventTypeSlug)" else { return nil }
        self.asked = nil
        return Date().timeIntervalSince(asked.at) < 60 ? asked.time : nil
    }
}
