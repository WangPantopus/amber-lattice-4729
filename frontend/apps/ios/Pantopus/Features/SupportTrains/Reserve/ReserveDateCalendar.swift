//
//  ReserveDateCalendar.swift
//  Pantopus
//
//  The dates of a support train on a month calendar, beside the list of the
//  open ones on a big screen: the first step of signing up
//  (`ReserveSlotSheet`). A helper sees at a glance which days still need help,
//  which are covered and which are their own, and picks an open one there or in
//  the list. Phones and narrow windows have the list alone.
//

import SwiftUI

/// A train's dates by the day they are on. Nil where a calendar would be wrong or no help: a date that doesn't say its
/// day, or a single day to choose from.
struct ReserveOpenDays {
    /// What the days look like: one with an open date as open, whatever else is on it, for it can be picked; then the
    /// helper's own, then a covered one.
    let marks: [Date: SlotCalendarState]
    let firstMonth: Date
    let lastMonth: Date
    private let byDay: [Date: [ReserveSlotOption]]

    init?(_ options: [ReserveSlotOption], context: ReserveSheetContext) {
        var byDay: [Date: [ReserveSlotOption]] = [:]
        for option in options {
            guard let day = TrainDay.date(option.slotDate) else { return nil }
            byDay[day, default: []].append(option)
        }
        guard byDay.count > 1, let first = byDay.keys.min(), let last = byDay.keys.max() else { return nil }
        var marks: [Date: SlotCalendarState] = [:]
        for day in context.coveredDates.compactMap(TrainDay.date) {
            marks[day] = .filled
        }
        for day in context.ownDates.compactMap(TrainDay.date) {
            marks[day] = .mine
        }
        for day in byDay.keys {
            marks[day] = .open
        }
        self.byDay = byDay
        self.marks = marks
        firstMonth = TrainDay.month(of: first)
        lastMonth = TrainDay.month(of: last)
    }

    /// The open dates on a day, in the list's order (a day can have a lunch and a dinner).
    func options(on day: Date) -> [ReserveSlotOption] {
        byDay[day] ?? []
    }

    /// The day of a chosen date.
    func day(ofSlot slotId: String?) -> Date? {
        guard let slotId else { return nil }
        return byDay.first { $0.value.contains { $0.id == slotId } }?.key
    }
}

/// The calendar. A tap takes the day's first open date; the list beside it has any other.
struct ReserveDateCalendar: View {
    let days: ReserveOpenDays
    @Binding var slotId: String?

    var body: some View {
        TrainMonthCalendar(
            marks: days.marks,
            chosen: days.day(ofSlot: slotId),
            firstMonth: days.firstMonth,
            lastMonth: days.lastMonth,
            canChoose: { !days.options(on: $0).isEmpty },
            label: label,
            identifier: { "supportTrainReserveDay-\(days.options(on: $0).first?.id ?? "")" },
            choose: { slotId = days.options(on: $0).first?.id }
        )
        .accessibilityIdentifier("supportTrainReserveCalendar")
    }

    private func label(_ day: Date) -> String {
        let open = days.options(on: day)
        let says = if !open.isEmpty {
            open.map(\.slotLabel).joined(separator: " and ")
        } else if days.marks[day] == .mine {
            "your date"
        } else {
            "covered"
        }
        return "\(TrainDay.label(day)), \(says)"
    }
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
    let context = ReserveSheetContext(
        enabledModes: [.cook],
        restrictionChips: [],
        contactlessPreferred: false,
        coveredDates: ["2026-10-07", "2026-10-13"],
        ownDates: ["2026-10-15"]
    )
    if let days = ReserveOpenDays(options, context: context) {
        ReserveDateCalendar(days: days, slotId: .constant("s1"))
            .padding(Spacing.s5)
            .background(Theme.Color.appBg)
    }
}
