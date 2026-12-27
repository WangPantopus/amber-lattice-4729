//
//  TeamWeekHeatMap.swift
//  Pantopus
//
//  Booking availability on a big screen (the big screens build, 2026-12-20): how much of the team is open, hour by hour,
//  over the week the screen already loads, beside the team. In one column the coverage line says it, as on a phone.
//

import SwiftUI

/// How many of the team are open in each hour of the week.
struct TeamWeekHours: Equatable {
    struct Day: Identifiable, Equatable {
        /// YYYY-MM-DD.
        let id: String
        /// "Mon" and "21".
        let weekday: String
        let number: String
        /// Members open, by hour of `TeamWeekHours.hours`.
        let open: [Int]
    }

    let days: [Day]
    /// From the first hour anyone is open to the last.
    let hours: [Int]
    let teamSize: Int

    /// Nil when no one is open all week: the coverage note says that.
    init?(days dayKeys: [String], openHours: [String: [String: Set<Int>]], calendar: Calendar) {
        let used = openHours.values.flatMap(\.values).reduce(into: Set<Int>()) { $0.formUnion($1) }
        guard let first = used.min(), let last = used.max() else { return nil }
        let hours = Array(first...last)
        self.hours = hours
        teamSize = openHours.count
        days = dayKeys.map { key in
            let date = Self.date(key, calendar)
            return Day(
                id: key,
                weekday: date.map { calendar.shortWeekdaySymbols[calendar.component(.weekday, from: $0) - 1] } ?? "",
                number: date.map { String(calendar.component(.day, from: $0)) } ?? "",
                open: hours.map { hour in openHours.values.filter { $0[key]?.contains(hour) == true }.count }
            )
        }
    }

    private static func date(_ key: String, _ calendar: Calendar) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// "9 AM", or "09" where the device's clock has 24 hours, as the times beside it.
    static func label(_ hour: Int) -> String {
        TimeOfDay(hour: hour % 24, minute: 0).referenceDate().formatted(.dateTime.hour())
    }

    /// "Mon 21: 9 AM to 12 PM, 1 PM to 5 PM, up to 3 of 4 open"
    func spoken(_ day: Day) -> String {
        var spans: [(from: Int, to: Int)] = []
        for (hour, open) in zip(hours, day.open) where open > 0 {
            if let last = spans.last, last.to == hour {
                spans[spans.count - 1].to = hour + 1
            } else {
                spans.append((hour, hour + 1))
            }
        }
        guard !spans.isEmpty else { return "\(day.weekday) \(day.number): no one is open" }
        let times = spans.map { "\(Self.label($0.from)) to \(Self.label($0.to))" }.joined(separator: ", ")
        return "\(day.weekday) \(day.number): \(times), up to \(day.open.max() ?? 0) of \(teamSize) open"
    }
}

/// The week's open hours beside the team; nothing in one column, where the coverage line says it.
struct TeamWeekHeatMapBeside: View {
    let week: TeamWeekHours
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                BizOverline(text: "Open hours this week")
                BizCard(padding: EdgeInsets(top: Spacing.s3, leading: Spacing.s3, bottom: Spacing.s3, trailing: Spacing.s3)) {
                    TeamWeekHeatMap(week: week)
                }
            }
            .padding(.top, Spacing.s3)
        }
    }
}

/// Days across, hours down; each hour says how many are open and is darker the more there are.
private struct TeamWeekHeatMap: View {
    let week: TeamWeekHours

    private enum Level: CaseIterable {
        case none, some, half, everyone

        var label: String {
            switch self {
            case .none: "No one"
            case .some: "Some"
            case .half: "Half or more"
            case .everyone: "Everyone"
            }
        }

        var fill: Color {
            switch self {
            case .none: Theme.Color.appSurfaceSunken
            case .some: Theme.Color.business.opacity(0.15)
            case .half: Theme.Color.business.opacity(0.35)
            case .everyone: Theme.Color.businessSolid
            }
        }

        var ink: Color {
            switch self {
            case .none: Theme.Color.appTextMuted
            case .some: Theme.Color.business
            case .half: Theme.Color.appText
            case .everyone: Theme.Color.appTextInverse
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            grid
                .accessibilityRepresentation {
                    VStack {
                        ForEach(week.days) { day in Text(week.spoken(day)) }
                    }
                }
            legend.accessibilityHidden(true)
        }
    }

    private var grid: some View {
        Grid(alignment: .center, horizontalSpacing: 3, verticalSpacing: 3) {
            GridRow {
                Color.clear.frame(width: 34, height: 1)
                ForEach(week.days) { day in
                    VStack(spacing: 0) {
                        Text(day.weekday).font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.Color.appTextMuted)
                        Text(day.number).font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.Color.appText)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            ForEach(Array(week.hours.enumerated()), id: \.element) { index, hour in
                GridRow {
                    Text(TeamWeekHours.label(hour))
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .lineLimit(1)
                        .frame(width: 34, alignment: .leading)
                    ForEach(week.days) { day in
                        cell(day.open[index])
                    }
                }
            }
        }
    }

    private func cell(_ open: Int) -> some View {
        let level = level(open)
        return RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
            .fill(level.fill)
            .frame(height: 24)
            .frame(maxWidth: .infinity)
            .overlay {
                if open > 0 {
                    Text("\(open)").font(.system(size: 10.5, weight: .bold)).foregroundStyle(level.ink)
                }
            }
    }

    private func level(_ open: Int) -> Level {
        if open == 0 { return .none }
        if open >= week.teamSize { return .everyone }
        return open * 2 >= week.teamSize ? .half : .some
    }

    private var legend: some View {
        HStack(spacing: Spacing.s3) {
            ForEach(Level.allCases, id: \.self) { level in
                HStack(spacing: Spacing.s1) {
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous).fill(level.fill).frame(width: 13, height: 13)
                    Text(level.label)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
        }
    }
}
