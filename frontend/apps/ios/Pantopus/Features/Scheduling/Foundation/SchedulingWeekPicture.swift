//
//  SchedulingWeekPicture.swift
//  Pantopus
//
//  The week being set, drawn as a week, beside the editors of weekly hours on a big screen (the big screens build,
//  2026-12-20): each day's open times where they fall in the day, and how many hours that makes. It changes with the
//  hours, so a gap, an overlap or a day set to the wrong half of the day shows at once.
//

import SwiftUI

/// The open times of each weekday, for `SchedulingWeekPicture`.
struct SchedulingWeek: Equatable {
    /// A stretch of open time, in minutes since midnight.
    struct Span: Equatable {
        var from: Int
        var to: Int
    }

    struct Day: Identifiable, Equatable {
        /// 0 is Sunday, as in the availability rules.
        let weekday: Int
        /// In order, with overlapping or touching times as one.
        let open: [Span]

        var id: Int {
            weekday
        }

        var minutes: Int {
            open.reduce(0) { $0 + $1.to - $1.from }
        }
    }

    let days: [Day]
    /// The hours drawn: from the first one open to the last, at least eight.
    let firstHour: Int
    let lastHour: Int

    /// Nil when no day has a time that can be drawn. A time that ends before it starts is left out: the editor says so.
    init?(_ week: [(weekday: Int, ranges: [TimeRange])]) {
        days = week.map { Day(weekday: $0.weekday, open: Self.merged($0.ranges)) }
        let spans = days.flatMap(\.open)
        guard let from = spans.map(\.from).min(), let to = spans.map(\.to).max() else { return nil }
        var first = from / 60
        var last = (to + 59) / 60
        let missing = 8 - (last - first)
        if missing > 0 {
            // Short hours sit in the middle of the picture, as far as the day goes.
            first = max(0, min(first - missing / 2, 24 - 8))
            last = first + 8
        }
        firstHour = first
        lastHour = last
    }

    private static func merged(_ ranges: [TimeRange]) -> [Span] {
        let spans = ranges.filter(\.isValid)
            .map { range in
                // The last minute of the day stands for midnight ("Open 24 hours").
                let end = range.end.minutesSinceMidnight
                return Span(from: range.start.minutesSinceMidnight, to: end == 24 * 60 - 1 ? 24 * 60 : end)
            }
            .sorted { $0.from < $1.from }
        var merged: [Span] = []
        for span in spans {
            if let last = merged.last, span.from <= last.to {
                merged[merged.count - 1].to = max(last.to, span.to)
            } else {
                merged.append(span)
            }
        }
        return merged
    }

    /// "Open 5 days, 40 hours a week"
    var summary: String {
        let openDays = days.count { !$0.open.isEmpty }
        let total = days.reduce(0) { $0 + $1.minutes }
        return "Open \(openDays) \(openDays == 1 ? "day" : "days"), \(Self.hours(total)) \(total == 60 ? "hour" : "hours") a week"
    }

    /// "8", "7.5", "7.25"
    static func hours(_ minutes: Int) -> String {
        (Double(minutes) / 60).formatted(.number.precision(.fractionLength(0...2)))
    }

    /// "Monday, 9:00 AM to 12:00 PM, 1:00 PM to 5:00 PM"
    func spoken(_ day: Day) -> String {
        let name = Weekday.longName(day.weekday)
        guard !day.open.isEmpty else { return "\(name), closed" }
        return "\(name), " + day.open.map { "\(Self.clock($0.from)) to \(Self.clock($0.to))" }.joined(separator: ", ")
    }

    private static func clock(_ minutes: Int) -> String {
        minutes >= 24 * 60 ? "midnight" : TimeOfDay(hour: minutes / 60, minute: minutes % 60).display
    }
}

/// Days across, the day's hours down, the open times filled in.
struct SchedulingWeekPicture: View {
    let week: SchedulingWeek
    let accent: Color

    /// An hour is as tall as reads well for a working day; a longer one shares the height, so the picture stays beside
    /// the hours it draws.
    private var hourHeight: CGFloat {
        min(22, 264 / CGFloat(week.lastHour - week.firstHour))
    }

    private var laneHeight: CGFloat {
        hourHeight * CGFloat(week.lastHour - week.firstHour)
    }

    /// The hours that have a label and a line: every second one, further apart in a long day.
    private var marks: [Int] {
        let step = week.lastHour - week.firstHour > 16 ? 4 : 2
        return Array(stride(from: week.firstHour, through: week.lastHour, by: step))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(week.summary)
                .font(.system(size: 13.5, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            HStack(alignment: .top, spacing: Spacing.s1) {
                hourLabels
                ForEach(week.days) { day in
                    VStack(spacing: Spacing.s1) {
                        Text(Weekday.shortName(day.weekday))
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(day.open.isEmpty ? Theme.Color.appTextMuted : Theme.Color.appText)
                        lane(day)
                        Text(day.open.isEmpty ? "–" : "\(SchedulingWeek.hours(day.minutes)) h")
                            .font(.system(size: 10.5, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity)
                }
            }
            .accessibilityRepresentation {
                VStack {
                    ForEach(week.days) { day in Text(week.spoken(day)) }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scheduling.weekPicture")
    }

    /// Each label's middle on its hour's line, under a heading as tall as the days' names.
    private var hourLabels: some View {
        VStack(spacing: Spacing.s1) {
            Text(" ").font(.system(size: 10.5, weight: .bold))
            ZStack(alignment: .topLeading) {
                ForEach(marks, id: \.self) { hour in
                    Text(TeamWeekHours.label(hour))
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .lineLimit(1)
                        .fixedSize()
                        .frame(height: 12)
                        .offset(y: CGFloat(hour - week.firstHour) * hourHeight - 6)
                }
            }
            .frame(width: 36, height: laneHeight, alignment: .topLeading)
        }
    }

    private func lane(_ day: SchedulingWeek.Day) -> some View {
        ZStack(alignment: .top) {
            Theme.Color.appSurfaceSunken
            ForEach(marks.dropFirst(), id: \.self) { hour in
                Rectangle()
                    .fill(Theme.Color.appBorder)
                    .frame(height: 1)
                    .offset(y: CGFloat(hour - week.firstHour) * hourHeight)
            }
            ForEach(Array(day.open.enumerated()), id: \.offset) { _, span in
                RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                    .fill(accent)
                    .frame(height: max(3, CGFloat(span.to - span.from) / 60 * hourHeight))
                    .offset(y: (CGFloat(span.from) / 60 - CGFloat(week.firstHour)) * hourHeight)
            }
        }
        .frame(height: laneHeight, alignment: .top)
        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
    }
}

#if DEBUG
#Preview("A working week") {
    let nineToFive = TimeRange.nineToFive
    let morning = TimeRange(start: TimeOfDay(hour: 9, minute: 30), end: TimeOfDay(hour: 12, minute: 0))
    let afternoon = TimeRange(start: TimeOfDay(hour: 13, minute: 0), end: TimeOfDay(hour: 18, minute: 0))
    if let week = SchedulingWeek(Weekday.displayOrder.map { day in
        (weekday: day, ranges: day == 0 || day == 6 ? [] : day == 3 ? [morning, afternoon] : [nineToFive])
    }) {
        SchedulingWeekPicture(week: week, accent: Theme.Color.primary600)
            .padding(Spacing.s4)
            .frame(width: 380)
    }
}
#endif
