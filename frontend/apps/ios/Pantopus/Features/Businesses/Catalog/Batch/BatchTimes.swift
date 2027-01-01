//
//  BatchTimes.swift
//  Pantopus
//
//  A batch's days and times as its form holds them: the shop's clock, wherever the phone is.
//
//  Web: `business/catalog/batchTimes.ts`.
//

import Foundation

struct BatchTimes: Equatable {
    /// How far ahead a pickup day can be (the server's rule).
    static let mostDaysAhead = 14

    var calendar: Calendar
    /// The pickup day, and when it begins.
    private(set) var from: Date
    /// The time of day it ends; before `from` it is the next day's.
    var until: Date
    var orderUntil: Date

    /// A first batch: the next Saturday that is at least two days off, 9 to 12, to be ordered until noon the day before.
    init(first calendar: Calendar, now: Date = Date()) {
        self.calendar = calendar
        let today = calendar.startOfDay(for: now)
        let days = (2...8).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }
        let day = days.first { calendar.component(.weekday, from: $0) == 7 } ?? today
        let before = calendar.date(byAdding: .day, value: -1, to: day) ?? day
        from = Self.at(9, on: day, calendar)
        until = Self.at(12, on: day, calendar)
        orderUntil = Self.at(12, on: before, calendar)
    }

    /// The times of `batch`; with `again` the same on the next such weekday on which it can still be ordered.
    init?(_ batch: ItemBatchDTO, again: Bool, calendar: Calendar, now: Date = Date()) {
        guard let from = StorefrontTime.date(batch.pickupFrom), let until = StorefrontTime.date(batch.pickupUntil),
              let orderUntil = StorefrontTime.date(batch.orderUntil) else { return nil }
        self.calendar = calendar
        (self.from, self.until, self.orderUntil) = (from, until, orderUntil)
        guard again else { return }
        while self.orderUntil <= now {
            self.from = calendar.date(byAdding: .day, value: 7, to: self.from) ?? .distantFuture
            self.until = calendar.date(byAdding: .day, value: 7, to: self.until) ?? .distantFuture
            self.orderUntil = calendar.date(byAdding: .day, value: 7, to: self.orderUntil) ?? .distantFuture
        }
    }

    private static func at(_ hour: Int, on day: Date, _ calendar: Calendar) -> Date {
        calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
    }

    /// Another day takes the last moment to order along, never to a day that is over.
    mutating func begin(at new: Date, now: Date = Date()) {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: from), to: calendar.startOfDay(for: new)).day ?? 0
        from = new
        guard days != 0 else { return }
        until = calendar.date(byAdding: .day, value: days, to: until) ?? until
        let moved = calendar.date(byAdding: .day, value: days, to: orderUntil) ?? orderUntil
        let today = calendar.startOfDay(for: now)
        guard moved < today else { orderUntil = moved
            return
        }
        let clock = calendar.dateComponents([.hour, .minute], from: moved)
        orderUntil = calendar.date(bySettingHour: clock.hour ?? 0, minute: clock.minute ?? 0, second: 0, of: today) ?? moved
    }

    /// The same days and times on the wall, by another place's clock.
    mutating func read(by new: Calendar) {
        guard new.timeZone != calendar.timeZone else { return }
        let old = calendar
        func moved(_ date: Date) -> Date {
            new.date(from: old.dateComponents([.year, .month, .day, .hour, .minute], from: date)) ?? date
        }
        (from, until, orderUntil, calendar) = (moved(from), moved(until), moved(orderUntil), new)
    }

    /// The days its last moment to order can be on: from today, and not after the pickup day.
    func lastDays(now: Date = Date()) -> ClosedRange<Date> {
        let today = calendar.startOfDay(for: now)
        let after = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: max(from, now))) ?? from
        return today...after.addingTimeInterval(-60)
    }

    /// The days a pickup can be on.
    func days(now: Date = Date()) -> ClosedRange<Date> {
        let today = calendar.startOfDay(for: now)
        let last = calendar.date(byAdding: .day, value: Self.mostDaysAhead + 1, to: today) ?? today
        return today...last.addingTimeInterval(-60)
    }

    /// "2027-01-02" and "09:00", for the server.
    private func text(_ date: Date, _ format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter.string(from: date)
    }

    var body: ItemBatchBody {
        ItemBatchBody(
            pickupDay: text(from, "yyyy-MM-dd"),
            pickupFrom: text(from, "HH:mm"),
            pickupUntil: text(until, "HH:mm"),
            orderUntilDay: text(orderUntil, "yyyy-MM-dd"),
            orderUntilTime: text(orderUntil, "HH:mm")
        )
    }
}

extension BusinessCatalogItemRow {
    /// Something people order, at one price, whose count isn't a till's: it can be offered as a batch.
    var canBeBatch: Bool {
        status != .archived && (kind == .product || kind == .menuItem) && externalProvider == nil
            && (priceCents ?? 0) >= 50 && priceMaxCents == nil
    }
}
