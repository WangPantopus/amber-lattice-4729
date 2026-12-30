//
//  DeliverySettingsWords.swift
//  Pantopus
//
//  The days a shop delivers, in words, and what was typed for an amount (as `DeliverySettings.tsx` on the web).
//

import Foundation

enum DeliverySettingsWords {
    /// Monday first, as the shop plans its week. 0 is Sunday.
    static let week: [(day: Int, name: String)] = [
        (1, "Monday"), (2, "Tuesday"), (3, "Wednesday"), (4, "Thursday"), (5, "Friday"), (6, "Saturday"), (0, "Sunday")
    ]

    /// "Saturday, 11–1"; "Tue, Sat, 11–1"; "Tue, Sat" where their hours differ.
    static func days(_ times: [DeliveryHoursDTO]) -> String? {
        let all = week.compactMap { day in times.first { $0.day == day.day }.map { (name: day.name, hours: $0) } }
        guard let first = all.first else { return nil }
        if all.count == 1 { return "\(first.name), \(span(first.hours))" }
        let same = all.allSatisfy { $0.hours.from == first.hours.from && $0.hours.to == first.hours.to }
        let names = all.map { $0.name.prefix(3) }.joined(separator: ", ")
        return same ? "\(names), \(span(first.hours))" : names
    }

    /// "11–1"; with AM and PM where that could be read two ways.
    static func span(_ hours: DeliveryHoursDTO) -> String {
        let plain = hours.from >= "07:00" && hours.to <= "18:59" && hour(hours.to) - hour(hours.from) < 12
        return "\(clock(hours.from, half: !plain))\u{2013}\(clock(hours.to, half: !plain))"
    }

    private static func hour(_ time: String) -> Int {
        Int(time.prefix(2)) ?? 0
    }

    private static func clock(_ time: String, half: Bool) -> String {
        let hour = hour(time)
        let minute = time.suffix(2)
        return "\(hour % 12 == 0 ? 12 : hour % 12)\(minute == "00" ? "" : ":\(minute)")\(half ? (hour < 12 ? " AM" : " PM") : "")"
    }

    /// "$5.00", "5" or "12,50" in cents; nil when it is no amount. Zero is one.
    static func cents(_ typed: String) -> Int? {
        BusinessMoneyFormat.cents(fromDollars: typed) ?? (CatalogPrice.cents(typed) == 0 ? 0 : nil)
    }

    /// "11:00" on the clock of a time picker, whose own day and time zone never count.
    static func date(_ time: String) -> Date {
        Date(timeIntervalSinceReferenceDate: Double(hour(time) * 3600 + (Int(time.suffix(2)) ?? 0) * 60))
    }

    static func time(_ date: Date) -> String {
        let minutes = Int(date.timeIntervalSinceReferenceDate / 60) % 1440
        let kept = (minutes + 1440) % 1440
        return String(format: "%02d:%02d", kept / 60, kept % 60)
    }
}
