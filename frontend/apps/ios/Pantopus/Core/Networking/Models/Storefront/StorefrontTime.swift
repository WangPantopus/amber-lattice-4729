//
//  StorefrontTime.swift
//  Pantopus
//
//  The server's times on orders, bags and shops, and how the app says them.
//

import Foundation

/// The server's times (`2026-12-19T18:25:00.000Z`, with or without the fraction) and how the app says them.
public enum StorefrontTime {
    public static func date(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let whole = ISO8601DateFormatter()
        if let date = whole.date(from: raw) { return date }
        whole.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return whole.date(from: raw)
    }

    /// "10:20 AM", on the phone's clock, or on the clock of `zone` (where the business is).
    public static func clock(_ date: Date, in zone: TimeZone? = nil) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        if let zone { style.timeZone = zone }
        return date.formatted(style)
    }

    /// The name of that time zone ("Eastern Time") when the phone's clock reads differently there; nil when it reads
    /// the same, or the zone isn't known.
    public static func otherZoneName(_ identifier: String?, now: Date = Date()) -> String? {
        guard let zone = identifier.flatMap(TimeZone.init(identifier:)),
              zone.secondsFromGMT(for: now) != TimeZone.current.secondsFromGMT(for: now) else { return nil }
        return zone.localizedName(for: .generic, locale: .current)
    }

    /// When a paused shop is back: "at 2:30 PM" today, "tomorrow at 9:00 AM", "Monday at 9:00 AM".
    public static func backWords(
        _ date: Date,
        now: Date = Date(),
        calendar: Calendar = .current,
        in zone: TimeZone? = nil
    ) -> String {
        var calendar = calendar
        if let zone { calendar.timeZone = zone }
        if calendar.isDate(date, inSameDayAs: now) { return "at \(clock(date, in: zone))" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) {
            return "tomorrow at \(clock(date, in: zone))"
        }
        var weekday = Date.FormatStyle.dateTime.weekday(.wide)
        if let zone { weekday.timeZone = zone }
        return "\(date.formatted(weekday)) at \(clock(date, in: zone))"
    }
}
