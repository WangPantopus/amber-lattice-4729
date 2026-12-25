//
//  HomeCalendarMonth.swift
//  Pantopus
//
//  The Home calendar's month beside its agenda on a big screen (an iPad, the open iPhone Duo held sideways; founder,
//  2026-12-20: "not the same as iPhone simply"): every day of the month with a dot for what lands on it, the day
//  picked, and whose events show. There it takes the place of the week strip and the chip row above the agenda, which
//  phones and narrow windows keep.
//

import SwiftUI

/// The month the calendar shows: six weeks from Sunday, so it stays as tall from month to month.
struct HomeCalendarMonth: Equatable {
    struct Day: Equatable, Identifiable {
        /// ISO yyyy-MM-dd, as the week strip's days.
        let id: String
        let number: Int
        /// False for the days before and after the month that fill its first and last weeks.
        let isInMonth: Bool
        /// Events, and task, bill and delivery dates, on this day.
        let eventCount: Int
        /// "Thursday, December 24", read aloud.
        let spokenDate: String
    }

    /// "December 2026"
    let label: String
    /// The month's first day, ISO yyyy-MM-dd.
    let firstDay: String
    let days: [Day]
    let todayIsoDate: String

    /// Today is in this month.
    var isCurrent: Bool {
        days.contains { $0.isInMonth && $0.id == todayIsoDate }
    }

    /// The month `date` is in, with how many things land on each day by ISO day.
    static func containing(_ date: Date, counts: [String: Int], now: Date, calendar cal: Calendar) -> HomeCalendarMonth? {
        guard let first = cal.dateInterval(of: .month, for: date)?.start else { return nil }
        let lead = (cal.component(.weekday, from: first) - cal.firstWeekday + 7) % 7
        func formatter(_ format: String) -> DateFormatter {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = cal.timeZone
            formatter.dateFormat = format
            return formatter
        }
        let iso = formatter("yyyy-MM-dd")
        let spoken = formatter("EEEE, MMMM d")
        let days = (0..<42).compactMap { offset -> Day? in
            guard let day = cal.date(byAdding: .day, value: offset - lead, to: first) else { return nil }
            let id = iso.string(from: day)
            return Day(
                id: id,
                number: cal.component(.day, from: day),
                isInMonth: cal.isDate(day, equalTo: first, toGranularity: .month),
                eventCount: counts[id] ?? 0,
                spokenDate: spoken.string(from: day)
            )
        }
        return HomeCalendarMonth(
            label: formatter("MMMM yyyy").string(from: first),
            firstDay: iso.string(from: first),
            days: days,
            todayIsoDate: iso.string(from: now)
        )
    }
}

/// The month and whose events show, in the pane beside the agenda.
struct HomeCalendarMonthPane: View {
    let viewModel: HomeCalendarViewModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                if let month = viewModel.month {
                    HomeCalendarMonthGrid(
                        month: month,
                        selectedDay: viewModel.selectedDay,
                        // The month answers once the first load is in, when the phone's week strip comes in too.
                        isReady: viewModel.monthStrip != nil,
                        onSelectDay: { viewModel.selectDay(isoDate: $0) },
                        onShift: { viewModel.shiftMonth($0) },
                        onToday: { viewModel.jumpToToday() }
                    )
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                ContentDetailFlowLayout(spacing: Spacing.s2, lineSpacing: Spacing.s2) {
                    ForEach(viewModel.filterChips, id: \.self) { chip in
                        HomeCalendarFilterChip(chip: chip, isOn: chip == viewModel.memberFilter) {
                            viewModel.selectFilter(chip)
                        }
                    }
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appSurface)
    }
}

/// The month itself: its name and arrows, the weekdays and the days. It takes values, so any calendar can show it.
struct HomeCalendarMonthGrid: View {
    let month: HomeCalendarMonth
    /// The day picked, ISO yyyy-MM-dd; nil fills today.
    let selectedDay: String?
    /// False while the calendar's first load is on its way: the days and arrows show and don't answer.
    let isReady: Bool
    let onSelectDay: @MainActor (_ isoDate: String) -> Void
    let onShift: @MainActor (HomeCalendarViewModel.WeekShift) -> Void
    let onToday: @MainActor () -> Void

    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
    }

    var body: some View {
        VStack(spacing: Spacing.s2) {
            titleRow
            weekdayRow
            LazyVGrid(columns: columns, spacing: Spacing.s1) {
                ForEach(month.days) { day in
                    dayCell(day)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeCalendar_month")
    }

    private var titleRow: some View {
        HStack(spacing: Spacing.s1) {
            Text(month.label)
                .font(.system(size: 17, weight: .bold))
                .tracking(-0.2)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("homeCalendar_monthLabel")
            Spacer(minLength: Spacing.s2)
            if selectedDay != nil || !month.isCurrent {
                Button { onToday() } label: {
                    Text("Today")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.homeDark)
                        .padding(.horizontal, Spacing.s2)
                        .frame(height: 36)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("homeCalendar_monthToday")
            }
            monthButton(.chevronLeft, label: "Previous month", id: "homeCalendar_prevMonth", direction: .previous)
            monthButton(.chevronRight, label: "Next month", id: "homeCalendar_nextMonth", direction: .next)
        }
    }

    private func monthButton(
        _ icon: PantopusIcon,
        label: String,
        id: String,
        direction: HomeCalendarViewModel.WeekShift
    ) -> some View {
        Button { if isReady { onShift(direction) } } label: {
            Icon(icon, size: 19, color: Theme.Color.appTextSecondary)
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }

    private var weekdayRow: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, initial in
                Text(initial)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity)
            }
        }
        .accessibilityHidden(true)
    }

    /// As on the week strip: the picked day is filled, else today is; today beside another picked day keeps a ring.
    private func dayCell(_ day: HomeCalendarMonth.Day) -> some View {
        let isToday = day.id == month.todayIsoDate
        let isPicked = day.id == (selectedDay ?? month.todayIsoDate)
        return Button { if isReady { onSelectDay(day.id) } } label: {
            VStack(spacing: 3) {
                Text("\(day.number)")
                    .font(.system(size: 15, weight: isPicked ? .bold : .medium))
                    .monospacedDigit()
                    .foregroundStyle(
                        isPicked ? Theme.Color.appTextInverse
                            : day.isInMonth ? Theme.Color.appText : Theme.Color.appTextMuted
                    )
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(isPicked ? Theme.Color.homeSolid : Color.clear))
                    .overlay(Circle().strokeBorder(isToday && !isPicked ? Theme.Color.home : Color.clear, lineWidth: 1.5))
                HStack(spacing: 3) {
                    ForEach(0..<min(day.eventCount, 3), id: \.self) { _ in
                        Circle().fill(Theme.Color.home).frame(width: 5, height: 5)
                    }
                }
                .frame(height: 5)
                .opacity(day.isInMonth ? 1 : 0.5)
            }
            .frame(maxWidth: .infinity, minHeight: 46)
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spokenLabel(day))
        .accessibilityAddTraits(isPicked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("homeCalendar_day_\(day.id)")
    }

    private func spokenLabel(_ day: HomeCalendarMonth.Day) -> String {
        switch day.eventCount {
        case 0: day.spokenDate
        case 1: "\(day.spokenDate), 1 item"
        default: "\(day.spokenDate), \(day.eventCount) items"
        }
    }
}

/// Whose events show: All, Mine or a member.
struct HomeCalendarFilterChip: View {
    let chip: HomeCalendarViewModel.MemberFilter
    let isOn: Bool
    let onSelect: @MainActor () -> Void

    var body: some View {
        Button { onSelect() } label: {
            Text(label)
                .font(.system(size: 12, weight: isOn ? .bold : .semibold))
                .foregroundStyle(isOn ? Theme.Color.homeDark : Theme.Color.appTextStrong)
                .padding(.horizontal, 13)
                .frame(height: 30)
                .background(isOn ? Theme.Color.homeBg : Theme.Color.appSurface)
                .overlay(
                    Capsule().stroke(isOn ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(Capsule())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("homeCalendar_filter_\(label)")
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
    }

    private var label: String {
        switch chip {
        case .all: "All"
        case .mine: "Mine"
        case let .member(_, name): name.split(separator: " ").first.map(String.init) ?? name
        }
    }
}
