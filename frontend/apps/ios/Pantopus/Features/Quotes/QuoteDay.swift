//
//  QuoteDay.swift
//  Pantopus
//
//  What is already on the business's calendar on the day a job is given (the
//  big screens build, 2026-12-22): beside the time on a quote and on a new
//  visit, so it is picked around that day's other visits. The server still
//  says when nobody is free then. Read on a big screen only, each day once
//  while the sheet is open; someone who can't see the calendar, and a day
//  that can't be read, show nothing.
//

import Observation
import SwiftUI

/// The visits of the days looked at while a sheet is open.
@Observable
@MainActor
final class QuoteDayVisits {
    /// A day where the business is.
    struct Day: Hashable {
        let businessId: String
        let start: Date
        let end: Date

        init(businessId: String, of date: Date, in zone: TimeZone) {
            self.businessId = businessId
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            start = calendar.startOfDay(for: date)
            let next = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86400)
            end = next.addingTimeInterval(-1)
        }
    }

    struct Visit: Hashable, Identifiable {
        let id: String
        let start: Date
        let end: Date
        /// What it is and who it is for.
        let words: String

        /// The job would be on at the same time. One without a length is booked for an hour.
        func overlaps(_ jobStart: Date, minutes: Int?) -> Bool {
            start < jobStart.addingTimeInterval(TimeInterval((minutes ?? 60) * 60)) && end > jobStart
        }
    }

    private var days: [Day: [Visit]] = [:]
    private var unread: Set<Day> = []
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The day's visits in their order; nil while they are read, and when they can't be.
    func visits(on day: Day) -> [Visit]? {
        days[day]
    }

    func couldNotRead(_ day: Day) -> Bool {
        unread.contains(day)
    }

    func read(_ day: Day) async {
        guard days[day] == nil else { return }
        do {
            let answer: BookingsResponse = try await api.request(
                SchedulingEndpoints.getBookings(
                    owner: .business(id: day.businessId),
                    // The server goes by when a visit starts: one from the evening before may still be on.
                    from: QuoteTime.text(day.start.addingTimeInterval(-86400)),
                    to: QuoteTime.text(day.end)
                )
            )
            days[day] = Visit.list(answer.bookings).filter { $0.end > day.start }
            unread.remove(day)
        } catch {
            // Another day was tapped meanwhile: this one is read when it is picked again.
            guard !Task.isCancelled else { return }
            unread.insert(day)
        }
    }
}

private extension QuoteDayVisits.Visit {
    /// The bookings that take their time, earliest first, without those cancelled or declined. Everyone at a class has a
    /// booking of their own: the same service at the same time is one line.
    static func list(_ bookings: [BookingDTO]) -> [Self] {
        let taken = bookings.filter { ["pending", "confirmed", "completed"].contains($0.status) }
        let together = Dictionary(grouping: taken) { booking -> [String?] in
            [booking.eventTypeId ?? booking.id, booking.startAt, booking.endAt, booking.status == "pending" ? "pending" : nil]
        }
        return together.values.compactMap(Self.init).sorted { ($0.start, $0.end, $0.id) < ($1.start, $1.end, $1.id) }
    }

    /// Bookings of one service at one time, all of them confirmed or none.
    init?(_ bookings: [BookingDTO]) {
        guard let first = bookings.first, let start = QuoteTime.date(first.startAt) else { return nil }
        id = first.id
        self.start = start
        end = QuoteTime.date(first.endAt) ?? start
        if first.status == "pending" {
            // Not said yes to, or only waiting to be paid for, which the bookings page leaves out: its time counts, who it
            // is for stays there.
            words = bookings.count == 1 ? "Not confirmed yet" : "\(bookings.count) not confirmed yet"
        } else {
            let who = bookings.count == 1 ? first.inviteeName : "\(bookings.count) people"
            words = [first.serviceName, who].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        }
    }
}

/// The day's other visits, earliest first; one at the job's own time says so. A full day shows the ones around that time.
struct QuoteDayList: View {
    let calendar: QuoteDayVisits
    let day: QuoteDayVisits.Day
    let startAt: Date
    /// Minutes; nil while the length isn't said, which books an hour.
    let duration: Int?
    let timeZone: TimeZone
    /// Keeps room for two, so what is around it stays put from one day to the next.
    var holdsTwo = false
    let identifier: String

    @ScaledMetric private var roomForTwo: CGFloat = 80

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Already on \(QuoteTime.dayWords(startAt, in: timeZone))")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let visits = calendar.visits(on: day) {
                    let shown = near(visits)
                    ForEach(shown) { row($0) }
                    if visits.isEmpty {
                        quiet("No visits that day yet.")
                    } else if visits.count > shown.count {
                        quiet("\(visits.count - shown.count) more that day")
                    }
                } else {
                    Shimmer(height: 36, cornerRadius: Radii.sm)
                        .accessibilityLabel("Reading the calendar")
                }
            }
            .frame(minHeight: holdsTwo ? roomForTwo : nil, alignment: .top)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(identifier).day")
    }

    /// On a full day the ones around the job's own time, still in their order: the form goes on under them.
    private func near(_ visits: [QuoteDayVisits.Visit]) -> ArraySlice<QuoteDayVisits.Visit> {
        let most = 6
        guard visits.count > most else { return visits[...] }
        let next = visits.firstIndex { $0.end > startAt } ?? visits.count
        let first = min(max(0, next - most / 2), visits.count - most)
        return visits[first..<first + most]
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private func row(_ visit: QuoteDayVisits.Visit) -> some View {
        let isSameTime = visit.overlaps(startAt, minutes: duration)
        return HStack(spacing: Spacing.s2) {
            Capsule()
                .fill(isSameTime ? Theme.Color.warning : Theme.Color.business)
                .frame(width: 3)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(QuoteTime.clockWords(visit.start, to: visit.end, on: day.start, in: timeZone))
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: 0)
                    if isSameTime {
                        Text("Same time")
                            .scaledFont(12.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.warning)
                    }
                }
                if !visit.words.isEmpty {
                    Text(visit.words)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}
