//
//  CrewDayCostsSheet.swift
//  Pantopus
//
//  What a day cost the crew, in its own words: for whoever sees its money, and nobody else.
//

import SwiftUI

struct CrewDayCostsSheet: View {
    let day: CrewDayResultDTO
    let model: CrewDayResultsModel
    @State private var work: Int?
    @State private var trip: Int?
    @State private var hours: String
    @State private var note: String
    /// What is typed in a dollar box can't be read as an amount.
    @State private var isWorkUnread = false
    @State private var isTripUnread = false
    @State private var problem: String?
    /// "Take these away" was pressed: nothing of them is kept, so it asks once more.
    @State private var isSure = false

    init(day: CrewDayResultDTO, model: CrewDayResultsModel) {
        self.day = day
        self.model = model
        _work = State(initialValue: day.ownCosts.workCents)
        _trip = State(initialValue: day.ownCosts.tripCents)
        _hours = State(initialValue: day.ownCosts.minutes.map(Self.typed(minutes:)) ?? "")
        _note = State(initialValue: day.ownCosts.note ?? "")
    }

    /// 330 minutes stand there as "5.5".
    private static func typed(minutes: Int) -> String {
        (Double(minutes) / 60).formatted(.number.precision(.fractionLength(0...2)).grouping(.never).locale(Locale(identifier: "en_US")))
    }

    /// "5.5" or "5,5"; anything else would be read as another number.
    private var minutes: Int? {
        let typed = hours.trimmingCharacters(in: .whitespacesAndNewlines)
        guard typed.range(of: #"^(\d{1,4}([.,]\d{0,2})?|[.,]\d{1,2})$"#, options: .regularExpression) != nil else { return nil }
        let plain = typed.replacingOccurrences(of: ",", with: ".")
        return Double(plain.hasPrefix(".") ? "0" + plain : plain).map { Int(($0 * 60).rounded()) }
    }

    private var entered: CrewDayOwnCostsBody {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return .init(workCents: work, tripCents: trip, minutes: minutes, note: words.isEmpty ? nil : words)
    }

    private var isChanged: Bool {
        let was = day.ownCosts
        return work != was.workCents || trip != was.tripCents || hours != (was.minutes.map(Self.typed(minutes:)) ?? "")
            || note != (was.note ?? "") || isWorkUnread || isTripUnread
    }

    var body: some View {
        CrewDaySheet(
            title: "What this day cost you",
            line: "\(day.streetText), \(day.dateText)",
            holdsWork: isChanged,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: { model.costs = nil },
            content: { fields },
            dock: { buttons }
        )
    }

    @ViewBuilder private var fields: some View {
        CrewDayDollarBox(
            label: "Work",
            cents: $work,
            hint: "What you paid your people, and materials.",
            takesZero: true,
            isUnread: $isWorkUnread,
            identifier: "crewDay.costs.work"
        )
        CrewDayDollarBox(
            label: "The trip",
            cents: $trip,
            hint: "Fuel, dumping, the truck.",
            takesZero: true,
            isUnread: $isTripUnread,
            identifier: "crewDay.costs.trip"
        )
        CrewDayTextBox(
            label: "Hours for the crew",
            text: $hours,
            hint: "All people together, like 5.5.",
            limit: 7,
            keyboard: .decimalPad,
            identifier: "crewDay.costs.hours"
        )
        CrewDayTextBox(label: "A note for yourself (optional)", text: $note, limit: 200, lines: 2...4, identifier: "crewDay.costs.note")
        if let text = day.ownCosts.text { CrewDayQuietLine(icon: .lock, text: text) }
    }

    @ViewBuilder private var buttons: some View {
        CrewDayProblemNote(text: problem)
        if isSure {
            CrewDayWords(text: "Take this day's costs away for good? Nothing of them is kept.")
            PrimaryButton(title: "Take them away", isLoading: model.busy == "save") { problem = await model.save(.init(), day: day.id) }
                .accessibilityIdentifier("crewDay.costs.takeAway")
            GhostButton(title: "Keep them", isEnabled: model.busy == nil) { isSure = false }
        } else {
            PrimaryButton(title: "Save", isLoading: model.busy == "save") { await save() }
                .accessibilityIdentifier("crewDay.costs.save")
            if !day.ownCosts.isEmpty {
                CrewDayQuietButton(title: "Take these away") {
                    problem = nil
                    isSure = true
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.costs.remove")
            }
        }
    }

    private func save() async {
        problem = missing
        guard problem == nil else { return }
        if entered.isEmpty { isSure = true } else { problem = await model.save(entered, day: day.id) }
    }

    /// What can't be read, or that nothing is there. Emptied costs are taken away, which asks first.
    private var missing: String? {
        if isWorkUnread || isTripUnread { return "Enter an amount, like $425." }
        if minutes == nil, !hours.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Enter hours as a number, like 5.5." }
        return entered.isEmpty && day.ownCosts.isEmpty ? "Enter at least one of these." : nil
    }
}
