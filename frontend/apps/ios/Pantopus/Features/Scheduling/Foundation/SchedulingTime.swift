//
//  SchedulingTime.swift
//  Pantopus
//
//  Timezone helpers for the Calendarly wiring contract: ALWAYS pass `tz`
//  (IANA) on slot/calendar reads, render the backend-supplied `startLocal`,
//  but store/compare in UTC. These helpers parse UTC ISO timestamps, render a
//  UTC instant in a chosen IANA zone (for surfaces that need to reformat), and
//  source the IANA identifier list for the timezone selector.
//

import Foundation

public enum SchedulingTime {
    // MARK: - Parsing

    /// ISO-8601 parser tolerant of fractional seconds (the backend emits both
    /// `…Z` and `…​.SSSZ`).
    public static func parseUTC(_ iso: String) -> Date? {
        if let date = isoFractional.date(from: iso) { return date }
        return isoPlain.date(from: iso)
    }

    /// ISO8601DateFormatter is configured once and only read (`date(from:)` is
    /// thread-safe on Apple platforms), so sharing it is safe under strict
    /// concurrency.
    private nonisolated(unsafe) static let isoFractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private nonisolated(unsafe) static let isoPlain: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    // MARK: - Timezone source

    /// The device's IANA timezone identifier — the default `tz` to send on
    /// slot/calendar reads and the timezone selector's initial value.
    public static var deviceTimeZoneIdentifier: String {
        TimeZone.current.identifier
    }

    /// All IANA timezone identifiers, sorted — the timezone selector's source.
    public static var ianaIdentifiers: [String] {
        TimeZone.knownTimeZoneIdentifiers.sorted()
    }

    // MARK: - Rendering

    /// Render a UTC instant in the given IANA timezone. Returns `nil` if the
    /// identifier is unknown. Prefer the backend-supplied `startLocal` when
    /// present; use this only when reformatting client-side.
    public static func localString(
        utcISO: String,
        tz: String,
        dateStyle: DateFormatter.Style = .medium,
        timeStyle: DateFormatter.Style = .short
    ) -> String? {
        guard let date = parseUTC(utcISO), let zone = TimeZone(identifier: tz) else { return nil }
        let formatter = DateFormatter()
        formatter.timeZone = zone
        formatter.dateStyle = dateStyle
        formatter.timeStyle = timeStyle
        return formatter.string(from: date)
    }

    /// Render a `Date` in the given IANA timezone.
    public static func localString(
        date: Date,
        tz: String,
        dateStyle: DateFormatter.Style = .medium,
        timeStyle: DateFormatter.Style = .short
    ) -> String? {
        guard let zone = TimeZone(identifier: tz) else { return nil }
        let formatter = DateFormatter()
        formatter.timeZone = zone
        formatter.dateStyle = dateStyle
        formatter.timeStyle = timeStyle
        return formatter.string(from: date)
    }

    /// Format a `Date` as a `YYYY-MM-DD` UTC day key (for `from`/`to` slot
    /// queries, which the backend reads as ISO dates). The locale is pinned to
    /// `en_US_POSIX` (QA1480): this is a wire value, and `Locale.current`'s
    /// numbering system (e.g. ar/fa digits) would otherwise leak into the
    /// fixed format and NaN out server-side date parsing.
    public static func isoDay(_ date: Date) -> String {
        isoDay(date, in: TimeZone(identifier: "UTC"))
    }

    /// Format a `Date` as a `YYYY-MM-DD` day key in the given IANA timezone.
    /// Use this when the instant was derived with a tz-pinned calendar (e.g.
    /// `startOfDay` in the home's zone) — formatting that instant with the UTC
    /// overload shifts the day string by one for non-UTC zones. The unknown-tz
    /// fallback is `.current`, matching the `Calendar` fallback at the call
    /// sites that compute the instant.
    public static func isoDay(_ date: Date, tz: String) -> String {
        isoDay(date, in: TimeZone(identifier: tz) ?? .current)
    }

    private static func isoDay(_ date: Date, in timeZone: TimeZone?) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.timeZone = timeZone ?? TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}

extension SchedulingTime {
    enum VisitCadence: String, CaseIterable, Identifiable {
        case weekly = "Weekly"
        case biweekly = "Every 2 weeks"
        case monthly = "Monthly"

        var id: Self {
            self
        }
    }

    /// Count local calendar days, then require exactly one matching instant for every visit.
    struct VisitPattern {
        let cadence: VisitCadence
        let weekdayIndex: Int
        let timeOfDay: Date
        let count: Int
        let throughDate: Date?
        static let maxCount = 52

        func dates(from now: Date, calendar cal: Calendar) -> (dates: [Date], problem: String?) {
            let maxCount = Self.maxCount
            let day = cal.startOfDay(for: now)
            let delta = (weekdayIndex + 1 - cal.component(.weekday, from: day) + 7) % 7
            let minute = cal.component(.hour, from: timeOfDay) * 60 + cal.component(.minute, from: timeOfDay)
            let elapsed = cal.component(.hour, from: now) * 60 + cal.component(.minute, from: now)
            let days = delta == 0 && minute <= elapsed ? 7 : delta
            guard let first = cal.date(byAdding: .day, value: days, to: day) else {
                return ([], "Choose another first day.")
            }
            var dates: [Date] = []
            for step in 0..<(throughDate == nil ? count : maxCount + 1) {
                let offset = cadence == .monthly ? step : step * (cadence == .weekly ? 7 : 14)
                guard let date = cal.date(byAdding: cadence == .monthly ? .month : .day, value: offset, to: first) else {
                    return ([], "Choose another day or repeat interval.")
                }
                if let throughDate, cal.compare(date, to: throughDate, toGranularity: .day) == .orderedDescending { break }
                if cadence == .monthly && cal.component(.day, from: date) != cal.component(.day, from: first) {
                    return ([], "That date is missing in a shorter month. Choose another first day or repeat interval.")
                }
                guard let start = Self.uniqueStart(on: date, minute: minute, calendar: cal) else {
                    return (
                        [],
                        "The clocks change on \(SchedulingTime.isoDay(date, tz: cal.timeZone.identifier)). Choose another day or time."
                    )
                }
                dates.append(start)
            }
            guard (1...maxCount).contains(dates.count) else {
                return ([], "Choose an end date that includes 1 to 52 visits.")
            }
            return (dates, nil)
        }

        private static func uniqueStart(on date: Date, minute: Int, calendar cal: Calendar) -> Date? {
            func resolve(_ policy: Calendar.RepeatedTimePolicy) -> Date? {
                cal.date(
                    bySettingHour: minute / 60,
                    minute: minute % 60,
                    second: 0,
                    of: date,
                    matchingPolicy: .strict,
                    repeatedTimePolicy: policy
                )
            }
            guard let start = resolve(.first), start == resolve(.last), cal.isDate(start, inSameDayAs: date) else { return nil }
            return start
        }
    }
}
