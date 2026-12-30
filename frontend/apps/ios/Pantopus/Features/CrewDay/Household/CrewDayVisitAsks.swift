//
//  CrewDayVisitAsks.swift
//  Pantopus
//
//  After a paid visit: a reminder next season, and hearing when this crew is back. Both are off until the household says so.
//

import SwiftUI

// MARK: - After a paid visit

struct CrewDayRemind: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel

    var body: some View {
        CrewDayChoice(
            title: "Remind me next season",
            detail: "We ask first. Nothing is ever booked for you.",
            isBox: true,
            isOn: visit.remindNextSeason
        ) {
            Task { await model.run("remind", CrewDayEndpoints.remind(visit: visit.id, isOn: !visit.remindNextSeason)) }
        }
        .disabled(model.busy != nil)
        .accessibilityIdentifier("crewDay.remind")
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
