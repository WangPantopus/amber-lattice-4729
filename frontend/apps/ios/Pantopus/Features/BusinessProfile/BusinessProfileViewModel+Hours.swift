//
//  BusinessProfileViewModel+Hours.swift
//  Pantopus
//
//  A business page's hours: the weekly table, the holidays under it, and "Open now" / "Closed · opens 8 AM". Days and
//  times are the location's own (`calendar` carries its time zone).
//

import Foundation

extension BusinessProfileViewModel {
    /// The main location's hours: never another location's in their place.
    func scopedHours(
        from rows: [BusinessHoursDTO],
        primaryLocationId: String?
    ) -> [BusinessHoursDTO] {
        guard let primaryLocationId else { return rows }
        return rows.filter { $0.locationId == nil || $0.locationId == primaryLocationId }
    }

    /// Where else the business is: each place as the public page gives it, with its own hours, holidays and clock.
    func otherLocations(_ answer: BusinessPublicResponse, mainId: String?, now: Date) -> [BusinessOtherLocation] {
        guard let mainId else { return [] }
        return places(BusinessPlacesDTO(answer), now: now).filter { $0.id != mainId }
    }

    /// Where its services can be had by walking in, its main place too.
    func walkInPlaces(_ answer: BusinessPublicResponse, now: Date) -> [BusinessOtherLocation] {
        let named = Set(answer.catalog.flatMap { $0.ways?.ways ?? [] }.flatMap(\.locationIds))
        guard !named.isEmpty else { return [] }
        return places(BusinessPlacesDTO(answer), now: now).filter { named.contains($0.id) }
    }

    /// Each place as the public page gives it, with its own hours, holidays and clock.
    func places(_ answer: BusinessPlacesDTO, now: Date) -> [BusinessOtherLocation] {
        answer.locations.compactMap { location in
            guard let place = buildServiceArea(location: location, profile: nil) else { return nil }
            var calendar = Calendar.current
            if let timeZone = location.timezone.flatMap(TimeZone.init(identifier:)) { calendar.timeZone = timeZone }
            let rows = answer.hours.filter { $0.locationId == location.id }
            let special = answer.specialHours.filter { $0.locationId == location.id }
            return BusinessOtherLocation(
                id: location.id,
                name: location.label.flatMap { $0.isEmpty ? nil : $0 } ?? place.title,
                place: place,
                phoneNumber: location.phone.flatMap { $0.isEmpty ? nil : $0 },
                status: computeOpenState(rows, special: special, openNow: answer.openNow[location.id], now: now, calendar: calendar),
                hours: buildHours(from: rows, weekday: calendar.component(.weekday, from: now) - 1),
                holidayHours: BusinessHolidayRow.rows(special, calendar: calendar)
            )
        }
    }

    /// One row a day, its hours in the order they open: lunch and dinner go under each other.
    func buildHours(from rows: [BusinessHoursDTO], weekday: Int) -> [BusinessHoursRow] {
        let byDay = Dictionary(grouping: rows) { max(0, min(6, $0.dayOfWeek)) }
        return byDay.sorted { $0.key < $1.key }.map { day, stretches in
            let open = stretches.filter { $0.isClosed != true }.sorted { (minutes($0.openTime) ?? -1) < (minutes($1.openTime) ?? -1) }
            return BusinessHoursRow(
                id: stretches.first?.id ?? "\(day)",
                dayLabel: fullDayName(day),
                timeLabel: open.isEmpty ? "Closed" : open.map(stretchLabel).joined(separator: "\n"),
                isClosed: open.isEmpty,
                isToday: day == weekday
            )
        }
    }

    private func stretchLabel(_ row: BusinessHoursDTO) -> String {
        if isAllDay(row) { return "Open 24 hours" }
        guard let open = row.openTime, let close = row.closeTime else { return "—" }
        return "\(formatTime(open)) – \(formatTime(close))"
    }

    /// Pure, testable open/closed projection. `now` + `calendar` are
    /// injected so tests can pin a weekday + time. A special day's hours stand in
    /// for the weekly ones, and the server's own answer (`openNow`) has the last word.
    func computeOpenState(
        _ rows: [BusinessHoursDTO],
        special: [BusinessSpecialHourDTO] = [],
        openNow: Bool? = nil,
        now: Date,
        calendar: Calendar
    ) -> BusinessOpenState? {
        guard let state = openState(BusinessOpenDays(rows: rows, special: special, now: now, calendar: calendar)) else {
            return nil
        }
        guard let openNow, openNow != state.isOpen else { return state }
        return openNow
            ? BusinessOpenState(isOpen: true, statusLabel: "Open now", statusDetail: "Hours vary today", chipLabel: "Open now")
            : BusinessOpenState(isOpen: false, statusLabel: "Closed now", statusDetail: "Hours vary today", chipLabel: "Closed")
    }

    private func openState(_ days: BusinessOpenDays) -> BusinessOpenState? {
        guard !days.isEmpty else { return nil }
        let minutesNow = days.minutesNow
        let today = days.rows(0)

        if today.contains(where: { isAllDay($0) }) {
            return BusinessOpenState(isOpen: true, statusLabel: "Open now", statusDetail: "Open 24 hours", chipLabel: "Open now")
        }
        // Overnight hours belong to the day the business opened, even when
        // the following day's own schedule is closed.
        let intervals = openIntervals(days.rows(-1), dayOffset: -1) + openIntervals(today, dayOffset: 0)
        if let close = closingTime(of: intervals, at: minutesNow) {
            return BusinessOpenState(
                isOpen: true,
                statusLabel: "Open now",
                statusDetail: "Closes \(formatTime(close))",
                chipLabel: "Open now"
            )
        }
        if let next = intervals.filter({ $0.start > minutesNow }).min(by: { $0.start < $1.start }) {
            return closedState(opening: "today", at: next.openTime, chipDay: "")
        }
        if let next = nextOpening(days) {
            return next
        }
        return BusinessOpenState(isOpen: false, statusLabel: "Closed", statusDetail: "Hours vary", chipLabel: "Closed")
    }

    /// One saved interval, in minutes from today's midnight: yesterday's start
    /// below zero, and an overnight interval ends past 24 hours.
    private struct OpenInterval {
        let start: Int
        let end: Int
        let openTime: String
        let closeTime: String
    }

    private func openIntervals(_ rows: [BusinessHoursDTO], dayOffset: Int) -> [OpenInterval] {
        let day = 24 * 60
        return rows.compactMap { row in
            guard row.isClosed != true,
                  let openTime = row.openTime, let open = minutes(openTime),
                  let closeTime = row.closeTime, let close = minutes(closeTime) else { return nil }
            return OpenInterval(
                start: open + dayOffset * day,
                end: (close < open ? close + day : close) + dayOffset * day,
                openTime: openTime,
                closeTime: closeTime
            )
        }
    }

    /// When the business next closes, or nil when no interval covers `minute`.
    /// Intervals that overlap or touch count as one: 9–2 and 12–5 close at 5.
    private func closingTime(of intervals: [OpenInterval], at minute: Int) -> String? {
        let covering = intervals.filter { $0.start <= minute && minute < $0.end }
        guard var last = covering.max(by: { $0.end < $1.end }) else { return nil }
        for interval in intervals.sorted(by: { $0.start < $1.start })
            where interval.start <= last.end && interval.end > last.end {
            last = interval
        }
        return last.closeTime
    }

    /// `chipDay`: the day in the short chip, with a space after it; nothing for today.
    private func closedState(opening whenLabel: String, at time: String, chipDay: String) -> BusinessOpenState {
        BusinessOpenState(
            isOpen: false,
            statusLabel: "Closed now",
            statusDetail: "Opens \(whenLabel) at \(formatTime(time))",
            chipLabel: "Closed · opens \(chipDay)\(formatTime(time))"
        )
    }

    private func nextOpening(_ days: BusinessOpenDays) -> BusinessOpenState? {
        for offset in 1...7 {
            guard let open = earliestOpening(days.rows(offset)) else { continue }
            if offset == 1 { return closedState(opening: "tomorrow", at: open, chipDay: "tomorrow ") }
            let day = fullDayName(days.weekday(offset))
            return closedState(opening: day, at: open, chipDay: "\(day.prefix(3)) ")
        }
        return nil
    }

    private func earliestOpening(_ rows: [BusinessHoursDTO]) -> String? {
        let openings = rows.compactMap { row -> (minute: Int, time: String)? in
            guard row.isClosed != true, let time = row.openTime, let minute = minutes(time) else { return nil }
            return (minute, time)
        }
        return openings.min { $0.minute < $1.minute }?.time
    }

    /// 00:00–23:59, or a `24:00` close: the editor's "Open 24 hours".
    private func isAllDay(_ row: BusinessHoursDTO) -> Bool {
        row.isClosed != true && minutes(row.openTime) == 0 && (minutes(row.closeTime) ?? 0) >= 23 * 60 + 59
    }

    private func minutes(_ raw: String?) -> Int? {
        guard let raw else { return nil }
        let parts = raw.split(separator: ":")
        guard parts.count >= 2, let hour = Int(parts[0]), let minute = Int(parts[1]) else { return nil }
        return hour * 60 + minute
    }

    private func formatTime(_ raw: String) -> String {
        BusinessHolidayRow.clock(raw)
    }

    private func fullDayName(_ index: Int) -> String {
        let names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        return names[max(0, min(6, index))]
    }
}

/// One of a business's places besides its main one.
public struct BusinessOtherLocation: Sendable, Hashable, Identifiable {
    public let id: String
    /// "Eastside shop".
    public let name: String
    public let place: BusinessServiceArea
    public let phoneNumber: String?
    public let status: BusinessOpenState?
    public let hours: [BusinessHoursRow]
    public let holidayHours: [BusinessHolidayRow]
}

/// The hours that stand on each day around today: the weekly ones, or a special day's own.
struct BusinessOpenDays {
    private let byWeekday: [Int: [BusinessHoursDTO]]
    private let special: [String: BusinessSpecialHourDTO]
    private let now: Date
    private let calendar: Calendar

    init(rows: [BusinessHoursDTO], special: [BusinessSpecialHourDTO], now: Date, calendar: Calendar) {
        byWeekday = Dictionary(grouping: rows) { max(0, min(6, $0.dayOfWeek)) }
        self.special = Dictionary(special.filter(\.replacesWeeklyHours).map { ($0.date, $0) }) { first, _ in first }
        self.now = now
        self.calendar = calendar
    }

    /// No weekly hours at all: a holiday alone doesn't say when a business is open.
    var isEmpty: Bool {
        byWeekday.isEmpty
    }

    var minutesNow: Int {
        calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
    }

    /// 0 (Sunday) to 6, `offset` days from today.
    func weekday(_ offset: Int) -> Int {
        ((calendar.component(.weekday, from: now) - 1 + offset) % 7 + 7) % 7
    }

    func rows(_ offset: Int) -> [BusinessHoursDTO] {
        let weekday = weekday(offset)
        guard let day = calendar.date(byAdding: .day, value: offset, to: now),
              let holiday = special[BusinessHolidayRow.key(day, calendar: calendar)] else { return byWeekday[weekday] ?? [] }
        guard !holiday.isClosed else { return [] }
        let row = BusinessHoursDTO(
            rowId: holiday.id,
            locationId: holiday.locationId,
            dayOfWeek: weekday,
            openTime: holiday.openTime,
            closeTime: holiday.closeTime,
            isClosed: false,
            notes: nil
        )
        return [row]
    }
}

/// One line of "Holiday hours": a day, or days in a row that read the same.
public struct BusinessHolidayRow: Sendable, Hashable, Identifiable {
    public let id: String
    /// "Thu, Dec 24" or "Dec 24 to Jan 1".
    public let dayLabel: String
    /// "Christmas Eve".
    public let name: String?
    /// "Closed", "9 AM – 1 PM", or "Usual hours" for a day that is only named.
    public let timeLabel: String
    public let isClosed: Bool

    static func rows(_ days: [BusinessSpecialHourDTO], calendar: Calendar) -> [BusinessHolidayRow] {
        var runs: [[(day: BusinessSpecialHourDTO, date: Date)]] = []
        for day in days.sorted(by: { $0.date < $1.date }) {
            guard let date = date(day.date, calendar: calendar) else { continue }
            if let last = runs.last?.last, reads(last.day, as: day),
               calendar.date(byAdding: .day, value: 1, to: last.date).map({ calendar.isDate($0, inSameDayAs: date) }) == true {
                runs[runs.count - 1].append((day, date))
            } else {
                runs.append([(day, date)])
            }
        }
        return runs.compactMap { run in
            guard let first = run.first, let last = run.last else { return nil }
            return BusinessHolidayRow(
                id: first.day.id,
                dayLabel: run.count == 1
                    ? words(first.date, "EEE, MMM d", calendar: calendar)
                    : "\(words(first.date, "MMM d", calendar: calendar)) to \(words(last.date, "MMM d", calendar: calendar))",
                name: first.day.label.flatMap { $0.isEmpty ? nil : $0 },
                timeLabel: time(first.day),
                isClosed: first.day.isClosed
            )
        }
    }

    private static func reads(_ one: BusinessSpecialHourDTO, as other: BusinessSpecialHourDTO) -> Bool {
        one.label == other.label && one.isClosed == other.isClosed && one.openTime == other.openTime && one.closeTime == other.closeTime
    }

    private static func time(_ day: BusinessSpecialHourDTO) -> String {
        if day.isClosed { return "Closed" }
        guard let open = day.openTime, let close = day.closeTime else { return "Usual hours" }
        return "\(clock(open)) – \(clock(close))"
    }

    /// The server's dates are Gregorian, whatever calendar the phone is set to; only the time zone is the caller's.
    private static func serverCalendar(_ calendar: Calendar) -> Calendar {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        return gregorian
    }

    /// "2026-12-24" for a moment, in the calendar's time zone.
    static func key(_ date: Date, calendar: Calendar) -> String {
        let parts = serverCalendar(calendar).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func date(_ key: String, calendar: Calendar) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        // Noon, so a change to or from summer time never moves the day.
        return serverCalendar(calendar).date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    static func words(_ date: Date, _ format: String, calendar: Calendar) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.calendar = serverCalendar(calendar)
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter.string(from: date)
    }

    /// "09:30" → "9:30 AM", "17:00" → "5 PM".
    static func clock(_ raw: String) -> String {
        let parts = raw.split(separator: ":")
        guard parts.count >= 2, let hour = Int(parts[0]), let minute = Int(parts[1]) else { return raw }
        let suffix = (12..<24).contains(hour) ? "PM" : "AM"
        let normalisedHour = hour % 12 == 0 ? 12 : hour % 12
        if minute == 0 {
            return "\(normalisedHour) \(suffix)"
        }
        return String(format: "%d:%02d %@", normalisedHour, minute, suffix)
    }
}
