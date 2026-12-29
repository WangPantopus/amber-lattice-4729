//
//  CrewDayFormHomes.swift
//  Pantopus
//
//  How many homes a day takes, and whether the crew comes anyway or only with enough of them.
//

import SwiftUI

struct CrewDayFormHomes: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    private var most: Int {
        max(list.limits.capacity, 1)
    }

    var body: some View {
        FormFieldGroup("Homes") {
            CrewDayPicker(
                label: "How many homes can you do?",
                hint: "Up to \(most). A full route offers a waitlist.",
                choices: (1...most).map { count in
                    (count, "\(count)\(model.fits.map { count > $0 ? " (more than fits)" : "" } ?? "")")
                },
                selection: Binding(get: { model.draft.capacity }, set: { count in
                    model.draft.capacity = count
                    model.draft.minHomes = max(2, min(model.draft.minHomes, count))
                    if count < 2 { model.draft.isConditional = false }
                }),
                identifier: "crewDay.form.capacity"
            )
            if model.can("commitment") {
                CrewDayField(label: "Are you coming anyway?", isGroup: true) {
                    VStack(spacing: Spacing.s2) {
                        CrewDayChoice(
                            title: "Yes, whoever books",
                            detail: "One home is enough. Best when you have a job nearby.",
                            isOn: !model.draft.isConditional
                        ) { model.draft.isConditional = false }
                        CrewDayChoice(
                            title: "Only if enough homes book",
                            detail: "It confirms by itself at your minimum. You can confirm sooner at the same prices. If it falls short, "
                                + "nobody pays.",
                            isOn: model.draft.isConditional
                        ) {
                            model.draft.isConditional = true
                            model.draft.minHomes = max(2, min(model.draft.minHomes, model.draft.capacity))
                        }
                        .disabled(model.draft.capacity < 2)
                        .accessibilityIdentifier("crewDay.form.conditional")
                    }
                }
            }
            if model.draft.isConditional { group }
        }
    }

    /// The first day it can be decided; an old draft's own date may already lie before it.
    private var today: Date {
        CrewDayClock.fromToday(0)
    }

    @ViewBuilder private var group: some View {
        if model.can("min_homes"), model.draft.capacity >= 2 {
            CrewDayPicker(
                label: "Homes you need",
                choices: (2...model.draft.capacity).map { ($0, "\($0)") },
                selection: $model.draft.minHomes,
                identifier: "crewDay.form.minimum"
            )
            if model.can("decide_by") { CrewDayDateBox(
                label: "Decide by",
                date: $model.draft.decideBy,
                range: today...max(today, model.draft.date ?? CrewDayClock.fromToday(max(list.limits.horizonDays, 1))),
                hint: "At least two days before. Empty: a week before.",
                identifier: "crewDay.form.decideBy"
            ) }
        }
        if model.can("show_count") {
            CrewDayChoice(
                title: "Show how many homes have joined",
                detail: "A number on the invitation, never who or which homes.",
                isBox: true,
                isOn: model.draft.showsCount
            ) { model.draft.showsCount.toggle() }
        }
    }
}
