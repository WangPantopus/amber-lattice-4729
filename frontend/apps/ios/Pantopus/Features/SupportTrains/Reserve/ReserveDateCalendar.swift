//
//  ReserveDateCalendar.swift
//  Pantopus
//
//  The open dates of a support train on a month calendar, beside the list of
//  them on a big screen: the first step of signing up (`ReserveSlotSheet`).
//  A helper sees at a glance which weekdays are open, and picks there or in
//  the list. Phones and narrow windows have the list alone.
//

import SwiftUI

/// A train's open dates by the day they are on. Nil where a calendar would be wrong or no help: a date that doesn't say
/// its day, or a single day to choose from.
struct ReserveOpenDays {
    /// Days are only days here, with no clock and no zone, so one fixed zone reads and draws them all.
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        calendar.firstWeekday = 1
        return calendar
    }()

    private let byDay: [Date: [ReserveSlotOption]]
    private let firstMonth: Date
    private let lastMonth: Date

    init?(_ options: [ReserveSlotOption]) {
        var byDay: [Date: [ReserveSlotOption]] = [:]
        for option in options {
            guard let day = Self.day(option.slotDate) else { return nil }
            byDay[day, default: []].append(option)
        }
        guard byDay.count > 1, let first = byDay.keys.min(), let last = byDay.keys.max() else { return nil }
        self.byDay = byDay
        firstMonth = Self.month(of: first)
        lastMonth = Self.month(of: last)
    }

    /// The open dates on a day, in the list's order (a day can have a lunch and a dinner).
    func options(on day: Date) -> [ReserveSlotOption] {
        byDay[day] ?? []
    }

    /// The month of a chosen date, or the first with an open one.
    func month(ofSlot slotId: String?) -> Date {
        guard let slotId, let day = byDay.first(where: { $0.value.contains { $0.id == slotId } })?.key else { return firstMonth }
        return Self.month(of: day)
    }

    var spansMonths: Bool {
        firstMonth != lastMonth
    }

    /// The month before or after this one, while there are open dates that way.
    func month(_ offset: Int, from month: Date) -> Date? {
        guard let next = Self.calendar.date(byAdding: .month, value: offset, to: month),
              next >= firstMonth, next <= lastMonth else { return nil }
        return next
    }

    /// "2026-10-11" as that day.
    private static func day(_ value: String?) -> Date? {
        let parts = (value ?? "").prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    private static func month(of day: Date) -> Date {
        calendar.date(from: calendar.dateComponents([.year, .month], from: day)) ?? day
    }
}

/// The calendar: a day with an open date has the dashed outline it has on the train's page, the chosen one is filled,
/// the rest are plain. A tap takes the day's first open date; the list beside it has any other.
struct ReserveDateCalendar: View {
    let days: ReserveOpenDays
    @Binding var slotId: String?
    /// The month the arrows turned to; nil shows the chosen date's.
    @State private var turnedTo: Date?

    private static let cellWidth: CGFloat = 36
    private static let cellHeight: CGFloat = 38
    private static let cellGap: CGFloat = 2
    static let width = 7 * cellWidth + 6 * cellGap

    private static let columns = Array(repeating: GridItem(.fixed(cellWidth), spacing: cellGap), count: 7)

    var body: some View {
        let month = turnedTo ?? days.month(ofSlot: slotId)
        VStack(alignment: .leading, spacing: Spacing.s1) {
            header(month)
            LazyVGrid(columns: Self.columns, alignment: .leading, spacing: Self.cellGap) {
                ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, letter in
                    Text(letter)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(height: 20)
                        .accessibilityHidden(true)
                }
            }
            LazyVGrid(columns: Self.columns, alignment: .leading, spacing: Self.cellGap) {
                ForEach(Array(cells(month).enumerated()), id: \.offset) { _, day in
                    if let day {
                        dayCell(day)
                    } else {
                        Color.clear.frame(height: Self.cellHeight)
                    }
                }
            }
        }
        .frame(width: Self.width, alignment: .leading)
        // A date picked in the list brings its month.
        .onChange(of: slotId) { turnedTo = nil }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("supportTrainReserveCalendar")
    }

    private func header(_ month: Date) -> some View {
        HStack(spacing: Spacing.s0) {
            Text(Self.monthName.string(from: month))
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            if days.spansMonths {
                turnButton(.chevronLeft, "Previous month", to: days.month(-1, from: month))
                turnButton(.chevronRight, "Next month", to: days.month(1, from: month))
            }
        }
        .frame(height: 40)
    }

    private func turnButton(_ icon: PantopusIcon, _ label: String, to month: Date?) -> some View {
        Button { turnedTo = month } label: {
            Icon(icon, size: 18, color: month == nil ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(month == nil)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private func dayCell(_ day: Date) -> some View {
        let open = days.options(on: day)
        let number = "\(ReserveOpenDays.calendar.component(.day, from: day))"
        if let first = open.first {
            let isChosen = open.contains { $0.id == slotId }
            Button {
                if !isChosen { slotId = first.id }
            } label: {
                Text(number)
                    .font(.system(size: 13, weight: isChosen ? .bold : .semibold))
                    .monospacedDigit()
                    .foregroundStyle(isChosen ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .frame(width: Self.cellWidth, height: Self.cellHeight)
                    .background(isChosen ? Theme.Color.primarySolid : Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay {
                        if !isChosen {
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .strokeBorder(Theme.Color.primary300, style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
                        }
                    }
                    .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(first.dateLabel), \(open.map(\.slotLabel).joined(separator: " and "))")
            .accessibilityAddTraits(isChosen ? [.isSelected] : [])
            .accessibilityIdentifier("supportTrainReserveDay-\(first.id)")
        } else {
            Text(number)
                .font(.system(size: 13))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(width: Self.cellWidth, height: Self.cellHeight)
                .accessibilityHidden(true)
        }
    }

    /// The month's days from their weekday on, always six weeks, so the calendar keeps its height from month to month.
    private func cells(_ month: Date) -> [Date?] {
        let calendar = ReserveOpenDays.calendar
        let blanks = calendar.component(.weekday, from: month) - 1
        let count = calendar.range(of: .day, in: .month, for: month)?.count ?? 0
        return (0..<42).map { index in
            guard index >= blanks, index < blanks + count else { return nil }
            return calendar.date(byAdding: .day, value: index - blanks, to: month)
        }
    }

    private static let monthName: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = ReserveOpenDays.calendar
        formatter.timeZone = ReserveOpenDays.calendar.timeZone
        formatter.dateFormat = "MMMM yyyy"
        return formatter
    }()
}

#Preview("Open dates") {
    let options = ["2026-10-06", "2026-10-08", "2026-10-08", "2026-10-20", "2026-11-03"].enumerated().map { index, day in
        ReserveSlotOption(
            id: "s\(index)",
            dateLabel: day,
            slotLabel: index == 2 ? "Lunch" : "Dinner",
            windowLabel: "5:00 pm – 7:00 pm",
            slotDate: day
        )
    }
    if let days = ReserveOpenDays(options) {
        ReserveDateCalendar(days: days, slotId: .constant("s1"))
            .padding(Spacing.s5)
            .background(Theme.Color.appBg)
    }
}
