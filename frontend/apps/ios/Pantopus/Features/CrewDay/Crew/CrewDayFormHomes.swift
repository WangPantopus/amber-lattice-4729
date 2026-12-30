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
            if let next = model.nextRoute, next.isOpen, let text = next.text {
                if model.isUnlikeNextRoute { CrewDayProblemNote(text: text) } else { CrewDayQuietLine(icon: .info, text: text) }
            }
            CrewDayPicker(
                label: "How many homes can you do?",
                hint: "Up to \(most). A full route offers a waitlist.",
                choices: (1...most).map { count in
                    (count, "\(count)\(model.fits.map { count > $0 ? " (more than fits)" : "" } ?? "")")
                },
                selection: Binding(get: { model.draft.capacity }, set: { count in
                    model.draft.capacity = count
                    model.hasPickedPlaces = true
                    model.draft.minHomes = max(2, min(model.draft.minHomes, count))
                    if count < 2 { model.draft.isConditional = false }
                }),
                identifier: "crewDay.form.capacity"
            )
            // Whoever fills a gap comes anyway.
            if !model.isGap, model.can("commitment") {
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
    }
}

/// The words of "Fill a gap", the same on the website and on Android.
enum CrewDayGap {
    static let title = "Fill a gap"
    static let line = "Offer guaranteed visits around the jobs you have. One home is enough."
    static let formLine = "Offer homes nearby the time you have left that day. You come whoever books, and your other customers "
        + "stay private."
}

extension CrewDayFormModel {
    /// How many homes fit in the time left, to say as they fill it in; the server has the last word.
    var fits: Int? {
        guard draft.hasOtherWork, draft.minutesPerHome > 0 else { return nil }
        // Each home takes one stretch: two short gaps never make a visit.
        let until = CrewDayClock.minutes(draft.until)
        var (homes, at) = (0, CrewDayClock.minutes(draft.from))
        let spans = draft.busy.map { (start: CrewDayClock.minutes($0.from), end: CrewDayClock.minutes($0.until)) }
            .sorted { $0.start < $1.start }
        for span in spans + [(start: until, end: until)] {
            homes += max(0, (min(until, span.start) - at) / draft.minutesPerHome)
            at = max(at, span.end)
        }
        return homes
    }

    /// As many places as fit into the free time, never more than usual, until the crew picks a number itself.
    func fillPlaces() {
        guard isGap, !hasPickedPlaces, nextRoute?.capacity == nil, draft.date != nil, let fits else { return }
        let most = max(list?.limits.capacity ?? draft.capacity, 1)
        let places = min(usual?.capacity ?? Draft().capacity, most, max(fits, 1))
        if places != draft.capacity { draft.capacity = places }
    }
}
