//
//  CardSheetDays.swift
//  Pantopus
//
//  How far off each occasion's day is, how to say it, and what is coming up,
//  from the server's list and this phone's own date. The website's rules
//  (`components/mailbox/cards/cardSearch.ts`), word for word.
//

import Foundation

/// A day as the server writes one ("2027-02-14"), so days compare as text.
enum CardSheetDay {
    /// Days have no time zone of their own: they are read, counted and written in one.
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }()

    /// The date on this phone's own clock, by the server's calendar even where the phone counts years by another.
    static func today(_ now: Date = ChristmasClock.now, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let day = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// Whole days from one to the other.
    static func away(from today: String, to day: String) -> Int {
        guard let start = date(today), let end = date(day) else { return 0 }
        return calendar.dateComponents([.day], from: start, to: end).day ?? 0
    }

    /// The day this many days before one.
    static func before(_ day: String, days: Int) -> String {
        guard let date = date(day), let earlier = calendar.date(byAdding: .day, value: -days, to: date) else { return day }
        let parts = calendar.dateComponents([.year, .month, .day], from: earlier)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// "Feb 14", "Dec 2027" or "Friday".
    static func words(_ day: String, _ format: String) -> String {
        guard let date = date(day) else { return "" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter.string(from: date)
    }
}

extension CardSheetList.Kind {
    /// The next time its day comes round from `today`, and how many days off that is; nil for any day.
    func nextDay(from today: String) -> (day: String, away: Int)? {
        guard let day = days?.first(where: { $0 >= today }) else { return nil }
        return (day, CardSheetDay.away(from: today, to: day))
    }

    /// "Feb 6", or "Mar 9 or 10" where the moon decides. Once this year's has passed: "Until Jan 10" while a late one can
    /// still be sent, then "Dec 2027", so it never reads as this week's.
    func dayLabel(today: String) -> String {
        guard let next = nextDay(from: today) else { return "" }
        if next.away > 300, open, let until, until >= today { return "Until \(CardSheetDay.words(until, "MMM d"))" }
        if next.away > 300, next.day.prefix(4) != today.prefix(4) { return CardSheetDay.words(next.day, "MMM yyyy") }
        return dayWords?[next.day] ?? CardSheetDay.words(next.day, "MMM d")
    }

    /// "Today", "Tomorrow", "Friday" within the week, then the date.
    func whenWords(today: String) -> String {
        guard let next = nextDay(from: today) else { return "" }
        if next.away < 2 { return next.away == 0 ? "Today" : "Tomorrow" }
        return next.away < 7 ? CardSheetDay.words(next.day, "EEEE") : dayLabel(today: today)
    }

    /// What a search says of it: when its day is or, while it can't be sent, the month its cards are taken out again
    /// ("Back in November").
    func answerWords(today: String) -> String {
        guard !open, let next = nextDay(from: today) else { return whenWords(today: today) }
        return "Back in \(CardSheetDay.words(CardSheetDay.before(next.day, days: lead ?? 14), "MMMM"))"
    }
}

extension CardSheetList {
    /// What stands in "Coming up", at most three: the days within their own lead, soonest first, each until it's over,
    /// then a season that is on. Never a quiet one, and never one that can't be made now.
    func comingUp(today: String) -> [Kind] {
        let open = kinds.filter { $0.open && $0.quiet != true }
        let days = open
            .compactMap { kind -> (kind: Kind, away: Int)? in
                guard let next = kind.nextDay(from: today), let lead = kind.lead, next.away <= lead else { return nil }
                return (kind, next.away)
            }
            .enumerated()
            .sorted { ($0.element.away, $0.offset) < ($1.element.away, $1.offset) }
            .map(\.element.kind)
        let seasons = open.filter { kind in
            (kind.season ?? []).contains { $0.count == 2 && today >= $0[0] && today <= $0[1] }
        }
        return Array((days + seasons).prefix(3))
    }
}
