//
//  CrewDayVisitAsks.swift
//  Pantopus
//
//  After a paid visit: a reminder next season, and hearing when this crew is back. Both are off until the household says so.
//

import SwiftUI

// MARK: - After a paid visit

extension CrewDayVisitDTO {
    /// A server that says there is nothing to remind of has no box; one from before it has the older switch.
    var offersReminder: Bool {
        status == "paid" && (reminder.now != nil || !reminder.isKnown)
    }
}

struct CrewDayRemind: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    @State private var problem: String?

    private var reminder: CrewDayReminderDTO? {
        visit.reminder.now
    }

    private var isOn: Bool {
        reminder?.on ?? visit.remindNextSeason
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(
                title: "Remind me next season",
                detail: reminder?.text ?? "We ask first. Nothing is ever booked for you.",
                isBox: true,
                isOn: isOn
            ) { save(!isOn, reminder?.months) }
                .accessibilityIdentifier("crewDay.remind")
            if let reminder, reminder.on {
                VStack(spacing: Spacing.s2) {
                    ForEach(reminder.choices) { choice in
                        CrewDayChoice(title: choice.label, detail: choice.text, isOn: choice.months == reminder.months) {
                            if choice.months != reminder.months { save(true, choice.months) }
                        }
                        .accessibilityIdentifier("crewDay.remind.in")
                    }
                }
                .padding(.leading, Spacing.s4)
                .accessibilityElement(children: .contain)
                .accessibilityLabel("When should we remind you?")
            }
            CrewDayProblemNote(text: problem)
        }
        .disabled(model.busy != nil)
    }

    private func save(_ isOn: Bool, _ months: Int?) {
        problem = nil
        let endpoint = months.map { CrewDayEndpoints.remind(visit: visit.id, isOn: isOn, months: $0) }
            ?? CrewDayEndpoints.remind(visit: visit.id, isOn: isOn)
        Task {
            guard await !model.run("remind", endpoint) else { return }
            problem = "\(isOn ? "This wasn't kept." : "The reminder isn't stopped yet.") \(model.problem ?? "")"
            model.problem = nil
        }
    }
}

/// "Tell me when they're back": off until the household turns it on. What wasn't kept is said beside the box itself.
struct CrewDayHearAgain: View {
    let hear: CrewDayHearAgainDTO
    let model: CrewDayVisitModel
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(title: hear.title, detail: hear.text, isBox: true, isOn: hear.on) { Task { await turn(!hear.on) } }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.hearAgain")
            CrewDayProblemNote(text: problem)
        }
    }

    private func turn(_ isOn: Bool) async {
        problem = nil
        let isKept = await model.run("hear", CrewDayEndpoints.hearAgain(visit: model.id, isOn: isOn))
        guard !isKept else { return }
        problem = "\(isOn ? "This wasn't kept." : "The messages aren't stopped yet.") \(model.problem ?? "")"
        model.problem = nil
    }
}
