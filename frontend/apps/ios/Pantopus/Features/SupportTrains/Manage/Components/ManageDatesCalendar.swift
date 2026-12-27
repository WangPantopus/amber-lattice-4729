//
//  ManageDatesCalendar.swift
//  Pantopus
//
//  The dates an organizer runs, on a month calendar over their rows on a big
//  screen (`ManageDatesSection`), and what a calendar of theirs needs to know
//  about each day, for the sheet that adds or edits one too
//  (`SlotEditorSheet`).
//

import SwiftUI

/// A train's dates to come, by the day they are on.
struct ManageTrainDays {
    /// Open while any date of the day still needs help.
    let marks: [Date: SlotCalendarState]
    private let byDay: [Date: [ManageSlotRow]]

    init(_ rows: [ManageSlotRow], from today: Date?) {
        var byDay: [Date: [ManageSlotRow]] = [:]
        for row in rows {
            guard let day = TrainDay.date(row.slotDate), today.map({ day >= $0 }) ?? true else { continue }
            byDay[day, default: []].append(row)
        }
        self.byDay = byDay
        marks = byDay.mapValues { $0.contains(where: \.isEditable) ? .open : .filled }
    }

    /// The first date of a day that can still be changed.
    func editable(on day: Date) -> ManageSlotRow? {
        byDay[day]?.first(where: \.isEditable)
    }

    /// The kinds of date on a day, each once.
    func kinds(on day: Date) -> [String] {
        kinds(of: byDay[day] ?? [])
    }

    /// What VoiceOver says for a day: "Tuesday, October 20, Lunch open, Dinner covered".
    func label(_ day: Date) -> String {
        let rows = byDay[day] ?? []
        let open = kinds(of: rows.filter(\.isEditable)).joined(separator: " and ")
        let covered = kinds(of: rows.filter { !$0.isEditable }).joined(separator: " and ")
        var says = [TrainDay.label(day)]
        if !open.isEmpty { says.append("\(open) open") }
        if !covered.isEmpty { says.append("\(covered) covered") }
        return says.joined(separator: ", ")
    }

    private func kinds(of rows: [ManageSlotRow]) -> [String] {
        rows.map(\.slotLabel).reduce(into: []) { kinds, kind in
            if !kinds.contains(kind) { kinds.append(kind) }
        }
    }
}

/// The calendar over the dates' rows, where the gaps between them show. A day without a date, or with one somebody has,
/// opens "Add a date" on it; one that still needs help opens its date.
struct ManageDatesCalendar: View {
    let days: ManageTrainDays
    /// Today where the train is.
    let today: Date
    /// Somebody who sees the dates but can't change them turns the months, up to the last one with a date.
    let readOnly: Bool
    let onAdd: @MainActor (Date) -> Void
    let onEdit: @MainActor (ManageSlotRow) -> Void

    var body: some View {
        let thisMonth = TrainDay.month(of: today)
        TrainMonthCalendar(
            marks: days.marks,
            chosen: nil,
            today: today,
            firstMonth: thisMonth,
            lastMonth: readOnly ? days.marks.keys.max().map(TrainDay.month) ?? thisMonth : nil,
            opensOn: days.marks.keys.min().map(TrainDay.month) ?? thisMonth,
            canChoose: { !readOnly && $0 >= today },
            label: days.label,
            kinds: days.kinds,
            identifier: { "manageTrainDay-\(TrainDay.calendar.component(.day, from: $0))" },
            choose: { day in
                if let row = days.editable(on: day) { onEdit(row) } else { onAdd(TrainDay.local(day)) }
            }
        )
        .accessibilityIdentifier("manageTrainCalendar")
    }
}

#Preview("An organizer's dates") {
    let rows = [("2026-10-06", 0), ("2026-10-08", 1), ("2026-10-20", 0), ("2026-10-20", 1)].enumerated().map { index, date in
        ManageSlotRow(
            id: "s\(index)",
            dateLabel: date.0,
            metaLabel: "Dinner · 5:00 pm – 7:00 pm",
            badge: date.1 == 0 ? "Open" : "Reserved",
            slotDate: date.0,
            slotLabel: index == 3 ? "Lunch" : "Dinner",
            supportMode: "meal",
            startTime: nil,
            endTime: nil,
            filledCount: date.1,
            status: date.1 == 0 ? "open" : "full"
        )
    }
    if let today = TrainDay.date("2026-10-05") {
        ManageDatesCalendar(
            days: ManageTrainDays(rows, from: today),
            today: today,
            readOnly: false,
            onAdd: { _ in },
            onEdit: { _ in }
        )
        .padding(Spacing.s5)
        .background(Theme.Color.appBg)
    }
}
