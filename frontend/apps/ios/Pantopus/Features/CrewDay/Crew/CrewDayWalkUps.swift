//
//  CrewDayWalkUps.swift
//  Pantopus
//
//  The switch for homes that join at the truck, and how many minutes the crew keeps for itself after each.
//

import SwiftUI

struct CrewDayWalkUps: View {
    let day: CrewDayDetailDTO
    let walkUps: CrewDayWalkUpsDTO
    let model: CrewDayPageModel

    /// The usual ones, and what was kept from elsewhere.
    private var spares: [Int] {
        Set([0, 10, 15, 30, 45, 60, walkUps.spareMinutes]).sorted()
    }

    var body: some View {
        CrewDayPanel(title: walkUps.title, identifier: "crewDay.walkUps") {
            CrewDayChoice(title: "Let homes join on the day", detail: walkUps.text, isBox: true, isOn: walkUps.on) {
                save(!walkUps.on, walkUps.spareMinutes)
            }
            .disabled(model.busy != nil || !walkUps.canChange || (walkUps.why != nil && !walkUps.on))
            .accessibilityIdentifier("crewDay.walkUps.switch")
            if let why = walkUps.why {
                CrewDayWords(text: why + (day.form.minutesPerHome == nil ? " It's under Edit." : ""))
            } else if walkUps.on, walkUps.canChange {
                CrewDayField(
                    label: "Minutes to keep spare",
                    hint: "Added to the \(day.form.minutesPerHome ?? 0) minutes a home takes, before one more can join.",
                    isGroup: true
                ) {
                    CrewDayPills(
                        choices: spares.map { ($0, $0 == 0 ? "None" : "\($0) min") },
                        isOn: { walkUps.spareMinutes == $0 },
                        pick: { spare in
                            if spare != walkUps.spareMinutes { save(true, spare) }
                        }
                    )
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.walkUps.spare")
            }
            // Beside the switch only where it was the switch that was refused.
            if model.sheet == nil, model.problemKey == Self.key { CrewDayProblemNote(text: model.problem) }
        }
    }

    static let key = "walk_ups"

    private func save(_ isOn: Bool, _ spare: Int) {
        Task { await model.run(Self.key, CrewDayCrewEndpoints.walkUps(day: day.id, isOn: isOn, spareMinutes: spare)) }
    }
}
