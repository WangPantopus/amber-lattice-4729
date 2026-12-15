//
//  BusinessHoursWeek.swift
//  Pantopus
//
//  A location's weekly hours between the server's rows and the editor's days: up to three open times a day, a close
//  before the open meaning the next morning, and a closed day as one row. A day nobody changed goes back exactly as it
//  came, notes and all.
//

import Foundation

struct BusinessHoursWeek: Equatable {
    var days: [DayHours]
    private let saved: [DayHours]
    private let rows: [BusinessHoursDTO]

    /// As many open times as the server takes in a day.
    static let maxRanges = 3

    /// `shown` is the week on screen: a day the server kept as it is there stays the same day, so nothing on screen moves.
    init(rows: [BusinessHoursDTO] = [], shown: BusinessHoursWeek? = nil) {
        self.rows = rows
        let byDay = Dictionary(grouping: rows, by: \.dayOfWeek)
        let days = Weekday.displayOrder.map { weekday -> DayHours in
            let ranges = (byDay[weekday] ?? []).compactMap(Self.range).sorted { $0.start < $1.start }
            let day = DayHours(weekday: weekday, isEnabled: !ranges.isEmpty, ranges: ranges)
            guard let before = shown?.days.first(where: { $0.weekday == weekday }), before.isEnabled == day.isEnabled,
                  before.ranges.map(\.start) == ranges.map(\.start), before.ranges.map(\.end) == ranges.map(\.end)
            else { return day }
            return before
        }
        self.days = days
        saved = days
    }

    var isDirty: Bool {
        // A day that is off is the same day, whatever times it remembers.
        zip(days, saved).contains { $0 != $1 && ($0.isEnabled || $1.isEnabled) }
    }

    /// Nothing has ever been saved for this location.
    var isUnset: Bool {
        rows.isEmpty
    }

    static func == (lhs: BusinessHoursWeek, rhs: BusinessHoursWeek) -> Bool {
        lhs.days == rhs.days && lhs.rows == rhs.rows
    }

    // MARK: - Editing

    mutating func setOpen(_ isOpen: Bool, weekday: Int) {
        change(weekday) { day in
            day.isEnabled = isOpen
            if isOpen, day.ranges.isEmpty { day.ranges = [.nineToFive] }
        }
    }

    /// Another open time an hour after the last one closes: lunch, then dinner.
    mutating func addRange(weekday: Int) {
        change(weekday) { day in
            guard day.ranges.count < Self.maxRanges else { return }
            let last = day.ranges.last?.end.minutesSinceMidnight ?? 8 * 60
            let start = min(last + 60, 22 * 60)
            let end = min(start + 3 * 60, 23 * 60)
            day.ranges.append(TimeRange(
                start: TimeOfDay(hour: start / 60, minute: start % 60),
                end: TimeOfDay(hour: end / 60, minute: end % 60)
            ))
        }
    }

    mutating func setRange(_ id: UUID, start: TimeOfDay, end: TimeOfDay, weekday: Int) {
        change(weekday) { day in
            guard let index = day.ranges.firstIndex(where: { $0.id == id }) else { return }
            day.ranges[index].start = start
            day.ranges[index].end = end
            day.ranges.sort { $0.start < $1.start }
        }
    }

    mutating func removeRange(_ id: UUID, weekday: Int) {
        change(weekday) { day in
            day.ranges.removeAll { $0.id == id }
            if day.ranges.isEmpty { day.isEnabled = false }
        }
    }

    mutating func copy(from weekday: Int, to targets: [Int]) {
        guard let source = days.first(where: { $0.weekday == weekday }) else { return }
        for target in targets where target != weekday {
            change(target) { day in
                day.isEnabled = source.isEnabled
                day.ranges = source.ranges.map { TimeRange(start: $0.start, end: $0.end) }
            }
        }
    }

    mutating func useNineToFive() {
        for weekday in 1...5 {
            change(weekday) { day in
                day.isEnabled = true
                day.ranges = [.nineToFive]
            }
        }
    }

    private mutating func change(_ weekday: Int, _ edit: (inout DayHours) -> Void) {
        guard let index = days.firstIndex(where: { $0.weekday == weekday }) else { return }
        edit(&days[index])
    }

    // MARK: - Saving

    /// What the person has to fix first; nil when the week can be saved. The server checks the same.
    var problem: String? {
        for day in days where day.isEnabled {
            let name = Weekday.longName(day.weekday)
            if day.ranges.contains(where: { $0.start == $0.end }) { return "\(name)'s opening and closing times must be different." }
            for (one, next) in zip(day.ranges, day.ranges.dropFirst()) where one.end <= one.start || next.start < one.end {
                return "\(name) has open times that overlap."
            }
        }
        return nil
    }

    var request: SetBusinessHoursRequest {
        SetBusinessHoursRequest(hours: days.flatMap { day -> [SetBusinessHoursDayRequest] in
            let before = rows.filter { $0.dayOfWeek == day.weekday }
            if !before.isEmpty, saved.first(where: { $0.weekday == day.weekday }) == day {
                return before.map {
                    SetBusinessHoursDayRequest(
                        dayOfWeek: $0.dayOfWeek,
                        openTime: $0.openTime,
                        closeTime: $0.closeTime,
                        isClosed: $0.isClosed ?? false,
                        notes: $0.notes
                    )
                }
            }
            guard day.isEnabled, !day.ranges.isEmpty else {
                return [SetBusinessHoursDayRequest(dayOfWeek: day.weekday, openTime: nil, closeTime: nil, isClosed: true)]
            }
            return day.ranges.map {
                SetBusinessHoursDayRequest(
                    dayOfWeek: day.weekday,
                    openTime: $0.start.hhmm,
                    closeTime: $0.end.hhmm,
                    isClosed: false
                )
            }
        })
    }

    private static func range(_ row: BusinessHoursDTO) -> TimeRange? {
        guard row.isClosed != true, let open = row.openTime.flatMap(TimeOfDay.init), let close = row.closeTime else { return nil }
        // A "24:00" close is the midnight that ends the day.
        if close.hasPrefix("24:") {
            let end = open.minutesSinceMidnight == 0 ? TimeOfDay(hour: 23, minute: 59) : TimeOfDay(hour: 0, minute: 0)
            return TimeRange(start: open, end: end)
        }
        return TimeOfDay(close).map { TimeRange(start: open, end: $0) }
    }
}
