//
//  MyDay.swift
//  Pantopus
//
//  What the two My day pages share: a day as read from the server, how it is read, and its words for dates and times.
//  A read answers for one person, one day and one time zone; anything else isn't shown.
//

import Foundation

/// A visit opened from My day. Its page shows it only while the day still has it at these times.
public struct MyDayStop: Hashable, Sendable {
    let id: String
    let start: Date
    let end: Date
    /// The day it was opened from, `YYYY-MM-DD`.
    let day: String
}

/// One line of the day: a visit, or time that is busy for a reason it doesn't say.
struct MyDayRow: Identifiable, Equatable {
    enum Kind: Equatable {
        case visit(MyDayVisitDTO)
        case busy
    }

    let id: String
    let kind: Kind
    let start: Date
    let end: Date

    var visit: MyDayVisitDTO? {
        if case let .visit(visit) = kind { return visit }
        return nil
    }

    var title: String {
        guard let visit else { return "Busy" }
        let name = visit.serviceName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "Visit" : name
    }
}

/// The day as read, in order of time.
struct MyDay: Equatable {
    let date: String
    let tz: String
    let rows: [MyDayRow]

    /// Nil when a time can't be read: half a day would look like a free one.
    init?(_ dto: MyDayDTO) {
        var rows: [MyDayRow] = []
        for visit in dto.visits {
            guard let start = SchedulingTime.parseUTC(visit.startAt), let end = SchedulingTime.parseUTC(visit.endAt) else { return nil }
            rows.append(MyDayRow(id: visit.id, kind: .visit(visit), start: start, end: end))
        }
        for busy in dto.busy {
            guard let start = SchedulingTime.parseUTC(busy.startAt), let end = SchedulingTime.parseUTC(busy.endAt) else { return nil }
            rows.append(MyDayRow(id: "busy-\(busy.startAt)", kind: .busy, start: start, end: end))
        }
        date = dto.date
        tz = dto.timezone
        self.rows = rows.sorted { $0.start < $1.start }
    }

    /// The next visit that starts on this day, after `now`.
    func upcoming(after now: Date) -> MyDayRow? {
        rows.first { $0.visit != nil && $0.start > now && SchedulingTime.isoDay($0.start, tz: tz) == date }
    }

    /// "2 confirmed visits · 1 other busy period".
    var summary: String {
        let visits = rows.count { $0.visit != nil }
        let busy = rows.count - visits
        return "\(visits) confirmed \(visits == 1 ? "visit" : "visits") · \(busy) other busy \(busy == 1 ? "period" : "periods")"
    }
}

/// Reads the day for the person who opened the page, and nobody who signed in since.
@MainActor
struct MyDayReader {
    enum Answer {
        case day(MyDay)
        /// No seat on the team, or not one that has a day.
        case denied
        /// The server knows no such day or business.
        case missing
        /// No connection, or no answer that can be used.
        case failed
        /// Nobody waits for it any more.
        case dropped
    }

    let businessId: String
    let client: SchedulingClient
    private let session = AuthManager.shared.requestSessionGeneration

    init(businessId: String, client: SchedulingClient) {
        self.businessId = businessId
        self.client = client
    }

    func read(date: String, tz: String, visitId: String? = nil) async -> Answer {
        guard isSamePerson else { return .denied }
        do {
            let dto: MyDayDTO = try await client.request(
                SchedulingEndpoints.myDay(businessId: businessId, date: date, tz: tz, visitId: visitId)
            )
            guard !Task.isCancelled else { return .dropped }
            guard isSamePerson else { return .denied }
            guard dto.date == date, dto.timezone == tz, let day = MyDay(dto) else { return .failed }
            return .day(day)
        } catch {
            guard isSamePerson else { return .denied }
            guard !Task.isCancelled else { return .dropped }
            switch error as? SchedulingError {
            case .forbidden: return .denied
            case .notFound: return .missing
            default: return .failed
            }
        }
    }

    private var isSamePerson: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }
}

/// Words for the day's dates and times, in the time zone it was read in.
enum MyDayTime {
    /// "10:45 AM", with the weekday when it isn't on `day`.
    static func clock(_ date: Date, on day: String, tz: String) -> String {
        let time = BookingsTime.timeString(date, tz: tz)
        guard SchedulingTime.isoDay(date, tz: tz) != day else { return time }
        return "\(BookingsTime.dateString(date, tz: tz, format: "EEE")) \(time)"
    }

    /// "10:45 AM – 11:45 AM".
    static func range(_ start: Date, _ end: Date, on day: String, tz: String) -> String {
        "\(clock(start, on: day, tz: tz)) – \(clock(end, on: day, tz: tz))"
    }

    /// "1 hr 15 min".
    static func length(_ start: Date, _ end: Date) -> String {
        let minutes = Int(end.timeIntervalSince(start) / 60)
        if minutes < 60 { return "\(minutes) min" }
        return minutes % 60 == 0 ? "\(minutes / 60) hr" : "\(minutes / 60) hr \(minutes % 60) min"
    }

    /// "Tuesday, Jan 5" for `YYYY-MM-DD`.
    static func name(of day: String, tz: String) -> String {
        noon(of: day, tz: tz).map { BookingsTime.dateString($0, tz: tz, format: "EEEE, MMM d") } ?? day
    }

    /// "America/Los Angeles".
    static func zoneName(_ tz: String) -> String {
        tz.replacingOccurrences(of: "_", with: " ")
    }

    /// Noon keeps the day the same across clock changes.
    static func noon(of day: String, tz: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar(tz).date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// The day `days` after (or before) this one.
    static func day(_ day: String, adding days: Int, tz: String) -> String? {
        noon(of: day, tz: tz)
            .flatMap { calendar(tz).date(byAdding: .day, value: days, to: $0) }
            .map { SchedulingTime.isoDay($0, tz: tz) }
    }

    private static func calendar(_ tz: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: tz) ?? .current
        return calendar
    }
}
