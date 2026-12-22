//
//  TrainMonthCalendar.swift
//  Pantopus
//
//  A support train's dates on a month calendar, in the colours of the train's
//  own page (`SlotCalendar`), on an iPad and the open iPhone Duo: beside the
//  open dates when a helper signs up (`ReserveSlotSheet`), over the dates the
//  organizer manages (`ManageDatesCalendar`), and beside a date's kind and
//  times when the organizer adds or edits one (`SlotEditorSheet`), so the days
//  that still need help show. Phones have the list, or the date picker, alone.
//

import SwiftUI

/// A day with no clock and no zone ("2026-10-11"): one fixed zone reads and draws them all.
enum TrainDay {
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        calendar.firstWeekday = 1
        return calendar
    }()

    /// "2026-10-11" as that day.
    static func date(_ value: String?) -> Date? {
        let parts = (value ?? "").prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// The day a date is on where this device is, as a date picker keeps it.
    static func day(ofLocal date: Date) -> Date {
        calendar.date(from: local.dateComponents([.year, .month, .day], from: date)) ?? date
    }

    /// The day's midnight where this device is.
    static func local(_ day: Date) -> Date {
        local.date(from: calendar.dateComponents([.year, .month, .day], from: day)) ?? day
    }

    static func month(of day: Date) -> Date {
        calendar.date(from: calendar.dateComponents([.year, .month], from: day)) ?? day
    }

    /// "Tuesday, June 3".
    static func label(_ day: Date) -> String {
        dayName.string(from: day)
    }

    /// "June 2026".
    static func monthLabel(_ day: Date) -> String {
        monthName.string(from: day)
    }

    private static var local: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        return calendar
    }

    private static let dayName = formatter("EEEE, MMMM d")
    private static let monthName = formatter("MMMM yyyy")

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter
    }
}

/// One month at a time, as wide as its place: a day with an open date has the dashed outline it has on the train's page,
/// a covered one and the reader's own their colours there, the chosen day is filled, today has a blue number with a line
/// under it, the rest are plain. Under it, what the colours say.
struct TrainMonthCalendar: View {
    /// What the train has on its days (open, covered, the reader's own).
    let marks: [Date: SlotCalendarState]
    let chosen: Date?
    /// Today where the train is.
    let today: Date?
    /// The first and last month the arrows go to; no last one goes on without end.
    let firstMonth: Date
    let lastMonth: Date?
    /// The month to begin with while no day is chosen.
    let opensOn: Date
    let canChoose: (Date) -> Bool
    /// What VoiceOver says for a day that can be chosen or has a colour.
    let label: (Date) -> String
    /// The kinds of date on a day ("Dinner"), under its number where the days are wide enough to say it.
    let kinds: (Date) -> [String]
    let identifier: (Date) -> String
    let choose: (Date) -> Void

    /// The month the arrows turned to; nil shows the chosen day's.
    @State private var turnedTo: Date?
    @State private var saysKinds = false

    private static let cellHeight: CGFloat = 44
    private static let cellGap: CGFloat = 2
    private static let weeks = 6
    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let weekdayLetters = ["S", "M", "T", "W", "T", "F", "S"]
    /// Seven days of 36 pt, the narrowest a finger hits well enough beside the list.
    static let narrowest: CGFloat = 7 * 36 + 6 * cellGap
    /// Seven days "Breakfast" fits in.
    private static let saysKindsFrom: CGFloat = 7 * 60 + 6 * cellGap

    var body: some View {
        let month = turnedTo ?? chosen.map(TrainDay.month) ?? opensOn
        let cells = cells(month)
        VStack(alignment: .leading, spacing: Spacing.s1) {
            header(month)
            HStack(spacing: Self.cellGap) {
                ForEach(Array((saysKinds ? Self.weekdays : Self.weekdayLetters).enumerated()), id: \.offset) { _, weekday in
                    Text(weekday)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 20)
            .accessibilityHidden(true)
            VStack(spacing: Self.cellGap) {
                ForEach(0..<Self.weeks, id: \.self) { week in
                    HStack(spacing: Self.cellGap) {
                        ForEach(0..<7, id: \.self) { weekday in
                            cell(cells[week * 7 + weekday])
                        }
                    }
                }
            }
            legend
        }
        .frame(minWidth: Self.narrowest, idealWidth: Self.narrowest, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { saysKinds = $0 >= Self.saysKindsFrom }
        // A day chosen elsewhere (the list) brings its month.
        .onChange(of: chosen) { turnedTo = nil }
        .accessibilityElement(children: .contain)
    }

    private func header(_ month: Date) -> some View {
        HStack(spacing: Spacing.s0) {
            Text(TrainDay.monthLabel(month))
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            if firstMonth != lastMonth {
                turnButton(.chevronLeft, "Previous month", to: turned(-1, from: month))
                turnButton(.chevronRight, "Next month", to: turned(1, from: month))
            }
        }
        .frame(height: 44)
    }

    /// The month before or after this one, while there is one to go to.
    private func turned(_ offset: Int, from month: Date) -> Date? {
        guard let next = TrainDay.calendar.date(byAdding: .month, value: offset, to: month),
              next >= firstMonth, lastMonth.map({ next <= $0 }) ?? true else { return nil }
        return next
    }

    private func turnButton(_ icon: PantopusIcon, _ label: String, to month: Date?) -> some View {
        Button { turnedTo = month } label: {
            Icon(icon, size: 18, color: month == nil ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(month == nil)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private func cell(_ day: Date?) -> some View {
        if let day {
            if canChoose(day) {
                Button {
                    if day != chosen { choose(day) }
                } label: {
                    face(day)
                        .contentShape(Rectangle())
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(says(day))
                .accessibilityAddTraits(day == chosen ? [.isSelected] : [])
                .accessibilityIdentifier(identifier(day))
            } else {
                face(day)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(says(day))
                    // A plain day has nothing to say.
                    .accessibilityHidden(marks[day] == nil && day != chosen && day != today)
            }
        } else {
            Color.clear.frame(height: Self.cellHeight)
        }
    }

    private func says(_ day: Date) -> String {
        day == today ? "Today, \(label(day))" : label(day)
    }

    private func face(_ day: Date) -> some View {
        let isChosen = day == chosen
        let mark = marks[day]
        let style = SlotCalendarCellStyle.of(mark ?? .unscheduled)
        let ink = ink(day, style: style)
        return VStack(spacing: 2) {
            Text("\(TrainDay.calendar.component(.day, from: day))")
                .font(.system(size: 13, weight: isChosen || day == today ? .bold : style.weight))
                .monospacedDigit()
                .overlay(alignment: .bottom) {
                    if day == today {
                        Capsule().fill(ink).frame(width: 14, height: 2).offset(y: 2)
                    }
                }
            if saysKinds {
                // A day without a date keeps the line, so the numbers of a week stand level.
                Text(kindsLine(day))
                    .font(.system(size: 10, weight: .medium))
                    .lineLimit(1)
            }
        }
        .foregroundStyle(ink)
        .frame(maxWidth: .infinity)
        .frame(height: Self.cellHeight)
        .background(isChosen ? Theme.Color.primarySolid : mark == nil ? .clear : style.background)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay {
            if !isChosen, mark != nil {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(
                        style.border,
                        style: StrokeStyle(lineWidth: style.borderWidth, dash: mark == .open ? [3, 2] : [])
                    )
            }
        }
    }

    private func ink(_ day: Date, style: SlotCalendarCellStyle) -> Color {
        if day == chosen { return Theme.Color.appTextInverse }
        // Today is blue, unless a colour says somebody has it.
        if day == today, marks[day] ?? .open == .open { return Theme.Color.primaryInk }
        return marks[day] == nil && canChoose(day) ? Theme.Color.appText : style.foreground
    }

    /// "Dinner", or "Lunch +1" for a day with more than one kind.
    private func kindsLine(_ day: Date) -> String {
        let kinds = kinds(day)
        guard let first = kinds.first else { return " " }
        return kinds.count > 1 ? "\(first) +\(kinds.count - 1)" : first
    }

    /// The colours on this calendar in the train page's words, once there is more than one to tell apart.
    @ViewBuilder
    private var legend: some View {
        let shown = [SlotCalendarState.open, .filled, .mine].filter { Set(marks.values).contains($0) }
        if shown.count > 1 || shown.first.map({ $0 != .open }) == true {
            HStack(spacing: Spacing.s3) {
                ForEach(shown, id: \.self) { SlotCalendarLegendChip(state: $0) }
            }
            .padding(.top, Spacing.s1)
        }
    }

    /// The month's days from their weekday on, always six weeks, so the calendar keeps its height from month to month.
    private func cells(_ month: Date) -> [Date?] {
        let calendar = TrainDay.calendar
        let blanks = calendar.component(.weekday, from: month) - 1
        let count = calendar.range(of: .day, in: .month, for: month)?.count ?? 0
        return (0..<Self.weeks * 7).map { index in
            guard index >= blanks, index < blanks + count else { return nil }
            return calendar.date(byAdding: .day, value: index - blanks, to: month)
        }
    }
}

#Preview("A train's dates") {
    let open = ["2026-10-06", "2026-10-08", "2026-10-20"].compactMap(TrainDay.date)
    let covered = ["2026-10-07", "2026-10-13"].compactMap(TrainDay.date)
    let marks = Dictionary(uniqueKeysWithValues: open.map { ($0, SlotCalendarState.open) } + covered.map { ($0, .filled) })
    if let first = open.first {
        TrainMonthCalendar(
            marks: marks,
            chosen: first,
            today: TrainDay.date("2026-10-05"),
            firstMonth: TrainDay.month(of: first),
            lastMonth: nil,
            opensOn: TrainDay.month(of: first),
            canChoose: { $0 >= first },
            label: { TrainDay.label($0) },
            kinds: { marks[$0] == nil ? [] : ["Dinner"] },
            identifier: { "day-\($0)" },
            choose: { _ in }
        )
        .padding(Spacing.s5)
        .background(Theme.Color.appBg)
    }
}
