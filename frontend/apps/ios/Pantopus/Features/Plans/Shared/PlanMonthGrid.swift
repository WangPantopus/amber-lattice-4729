//
//  PlanMonthGrid.swift
//  Pantopus
//
//  A month of days, drawn beside a plan's dates on a big screen (the big
//  screens build): the offered times on Pick a date, a series' dates on
//  Repeats. Each says for itself what a day looks like.
//

import SwiftUI

/// The months the plan pages draw.
enum PlanMonth {
    /// A month stays a month: its days don't drift apart in one wide column, nor its name and arrows from its days.
    static let width: CGFloat = 440

    /// On a big screen, beside the list or the choices it shows. Not at the accessibility text sizes, where seven days
    /// don't fit a line and the page is the phone's one stack.
    @MainActor
    static func isDrawn(at typeSize: DynamicTypeSize) -> Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    /// The first day of this date's month.
    static func start(of date: Date, _ calendar: Calendar) -> Date {
        calendar.date(from: calendar.dateComponents([.year, .month], from: date)) ?? calendar.startOfDay(for: date)
    }

    static func add(months: Int, to month: Date, _ calendar: Calendar) -> Date {
        calendar.date(byAdding: .month, value: months, to: month) ?? month
    }

    /// "December 2026".
    static func title(_ month: Date, _ calendar: Calendar) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: month)
    }

    /// The month's days in weeks of seven, from the calendar's first weekday; nil before the 1st and after the last.
    static func weeks(of month: Date, _ calendar: Calendar) -> [[Date?]] {
        let first = start(of: month, calendar)
        let count = calendar.range(of: .day, in: .month, for: first)?.count ?? 30
        let blanks = (calendar.component(.weekday, from: first) - calendar.firstWeekday + 7) % 7
        var days: [Date?] = Array(repeating: nil, count: blanks)
        days += (0..<count).map { calendar.date(byAdding: .day, value: $0, to: first) }
        days += Array(repeating: nil, count: (7 - days.count % 7) % 7)
        return stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<($0 + 7)]) }
    }

    /// "S M T W T F S", from the calendar's first weekday.
    static func letters(_ calendar: Calendar) -> [String] {
        let symbols = calendar.veryShortStandaloneWeekdaySymbols
        let first = calendar.firstWeekday - 1
        return Array(symbols[first...] + symbols[..<first])
    }
}

/// One month: the weekdays' letters and the days in weeks, each drawn by `day`.
struct PlanMonthGrid<Day: View>: View {
    /// Any day of the month.
    let month: Date
    let calendar: Calendar
    @ViewBuilder let day: (Date) -> Day

    var body: some View {
        VStack(spacing: 2) {
            HStack(spacing: 0) {
                ForEach(Array(PlanMonth.letters(calendar).enumerated()), id: \.offset) { _, letter in
                    Text(letter)
                        .planFont(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            ForEach(Array(PlanMonth.weeks(of: month, calendar).enumerated()), id: \.offset) { _, week in
                HStack(alignment: .top, spacing: 0) {
                    ForEach(Array(week.enumerated()), id: \.offset) { _, date in
                        // A blank keeps its seventh of the line.
                        VStack(spacing: 0) { if let date { day(date) } }
                            .frame(minWidth: 0, maxWidth: .infinity)
                    }
                }
            }
        }
    }
}

/// A day's number in its circle, which grows with the text and never past a seventh of the month.
struct PlanMonthDayNumber: View {
    enum Look {
        case plain, marked, favorite, chosen
    }

    let number: Int
    let look: Look
    @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = 36

    var body: some View {
        Text("\(number)")
            .planFont(look == .plain ? .small : .smallStrong)
            .monospacedDigit()
            .foregroundStyle(ink)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(minWidth: 0, maxWidth: size)
            .frame(height: size)
            .background(Circle().fill(fill))
    }

    private var ink: Color {
        switch look {
        case .plain: Theme.Color.appTextSecondary
        case .marked: Theme.Color.primary700
        case .favorite: Theme.Color.success
        case .chosen: Theme.Color.appTextInverse
        }
    }

    private var fill: Color {
        switch look {
        case .plain: .clear
        case .marked: Theme.Color.primary100
        case .favorite: Theme.Color.successLight
        case .chosen: Theme.Color.primary600
        }
    }
}
