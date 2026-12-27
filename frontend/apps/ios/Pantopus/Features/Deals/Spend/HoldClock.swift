//
//  HoldClock.swift
//  Pantopus
//
//  The hours of an automatic hold, as they are said and while they are being chosen (`docs/product/deal-agent/20-hold-hours-contract.md`,
//  section 1): apart for weekdays and the weekend, a range or "Any time", also past midnight.
//

import Foundation

/// "09:00" as the server writes it, and as it is read: "9 AM".
enum HoldClock {
    static let day = 24 * 60
    /// What is offered: every quarter of an hour.
    static let step = 15

    static func minutes(_ text: String) -> Int {
        let parts = text.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : 0
    }

    static func text(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }

    static func words(_ text: String) -> String {
        guard let utc = TimeZone(identifier: "UTC") else { return text }
        return DealTimes.hour(Date(timeIntervalSinceReferenceDate: Double(minutes(text)) * 60), zone: utc)
    }

    /// "6 PM to 2 AM", "Any time".
    static func words(_ day: HoldHours.Day) -> String {
        switch day {
        case let .range(from, to): "\(words(from)) to \(words(to))"
        case .any: "Any time"
        }
    }

    /// "8 AM to 9 PM", and the weekend beside it where that is another one: "8 AM to 9 PM, weekends any time".
    static func words(_ hours: HoldHours) -> String {
        guard hours.week != hours.weekend else { return words(hours.week) }
        return "\(words(hours.week)), weekends \(hours.weekend == .any ? "any time" : words(hours.weekend))"
    }
}

/// The hours while they are being chosen.
struct HoldHoursDraft: Equatable {
    struct Day: Equatable {
        var from: String
        var to: String
        var isAny: Bool

        /// "Any time" that is turned off again leaves the default, or the range that stood here before.
        init(_ day: HoldHours.Day) {
            switch day {
            case let .range(start, end): (from, to, isAny) = (start, end, false)
            case .any: (from, to, isAny) = ("08:00", "21:00", true)
            }
        }

        var value: HoldHours.Day {
            isAny ? .any : .range(from: from, to: to)
        }

        /// Counted past midnight, where they end the next morning.
        private var length: Int {
            (HoldClock.minutes(to) - HoldClock.minutes(from) + HoldClock.day) % HoldClock.day
        }

        /// Midnight itself still is the end of the day.
        var goesPastMidnight: Bool {
            !isAny && to != "00:00" && HoldClock.minutes(to) < HoldClock.minutes(from)
        }

        /// The night begins in the evening and ends the next morning.
        func reaches(into night: HoldHoursWords.Night) -> Bool {
            guard !isAny else { return true }
            let (starts, ends) = (HoldClock.minutes(night.from), HoldClock.minutes(night.to) + HoldClock.day)
            let first = HoldClock.minutes(from)
            // Counted on two days, so that a morning belongs to the night before it.
            return [first, first + HoldClock.day].contains { $0 < ends && $0 + length > starts }
        }

        /// The server says the same, and has the last word.
        func problem(least: Int) -> String? {
            if isAny { return nil }
            if from == to { return "Choose two different times, or \u{201C}Any time\u{201D}." }
            return length < least ? "Leave at least an hour." : nil
        }

        /// The last moment for a hold that has all of its thirty minutes inside them.
        var last: String {
            HoldClock.text((HoldClock.minutes(to) - 30 + HoldClock.day) % HoldClock.day)
        }
    }

    /// Before anything was read. Never "Any time", which is only ever somebody's choice.
    static let usual = HoldHoursDraft(HoldHours(week: .range(from: "08:00", to: "21:00"), weekend: .range(from: "08:00", to: "21:00")))

    var week: Day
    var weekend: Day

    init(_ hours: HoldHours) {
        (week, weekend) = (Day(hours.week), Day(hours.weekend))
    }

    var value: HoldHours {
        HoldHours(week: week.value, weekend: weekend.value)
    }

    func isPossible(_ words: HoldHoursWords) -> Bool {
        [week, weekend].allSatisfy { $0.problem(least: words.leastMinutes ?? 60) == nil }
    }

    var hasAny: Bool {
        week.isAny || weekend.isAny
    }

    /// What a range that reaches into the night can bring. With "Any time" that is said already.
    func night(_ words: HoldHoursWords) -> String? {
        guard let night = words.night, !hasAny || words.any == nil else { return nil }
        return [week, weekend].contains { $0.reaches(into: night) } ? night.line : nil
    }

    /// "Every hold, with all of its 30 minutes …", about a range they chose. Nil when there is none.
    func waits(_ words: HoldHoursWords) -> String? {
        guard let day = [week, weekend].first(where: { !$0.isAny }) else { return nil }
        if value == words.hours, let waits = words.waits { return waits.line }
        return "\(words.waitsFirst ?? "Every hold, with all of its 30 minutes.") "
            + "With \u{201C}until \(HoldClock.words(day.to))\u{201D} the last one is at \(HoldClock.words(day.last))."
    }
}
