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
                    if count < 2 {
                        model.draft.conditions.alsoHomes = false
                        if !model.draft.conditions.asksProceeds { model.draft.isConditional = false }
                    }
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
                        ) {
                            model.draft.isConditional = false
                            model.draft.conditions.asksProceeds = false
                            model.draft.conditions.minProceeds = nil
                        }
                        CrewDayChoice(
                            title: canSetAmount ? "Only if enough work is booked" : "Only if enough homes book",
                            detail: model.tripControls == nil
                                ? "It confirms by itself at your minimum. You can confirm sooner at the same prices. "
                                + "If it falls short, nobody pays."
                                : "Wait for Pantopus to confirm the day. If it falls short, nobody pays.",
                            isOn: model.draft.isConditional
                        ) {
                            model.draft.isConditional = true
                            if model.draft.capacity == 1 { model.draft.conditions.asksProceeds = true }
                            model.draft.minHomes = max(2, min(model.draft.minHomes, model.draft.capacity))
                        }
                        .disabled(model.draft.capacity < 2 && !canSetAmount)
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

    private var canSetAmount: Bool {
        model.tripControls?.leastProceeds == true
    }

    @ViewBuilder private var group: some View {
        if canSetAmount {
            CrewDayChoice(
                title: "Set a minimum for what the crew keeps",
                detail: "Only the crew sees it. The decision uses cards that hold 24 hours before the visit.",
                isBox: true,
                isOn: model.draft.conditions.asksProceeds
            ) {
                model.draft.conditions.asksProceeds.toggle()
                if !model.draft.conditions.asksProceeds { model.draft.conditions.minProceeds = nil }
            }
            .disabled(model.draft.capacity == 1)
            .accessibilityIdentifier("crewDay.form.requireProceeds")
            if model.draft.conditions.asksProceeds {
                CrewDayDollarBox(
                    label: "Minimum after fees, excluding sales tax",
                    cents: $model.draft.conditions.minProceeds,
                    hint: "Card fees are estimates. A saved card alone doesn't count.",
                    identifier: "crewDay.form.proceeds"
                )
                .id("crewDay.form.proceeds")
                if model.draft.capacity >= 2 {
                    CrewDayChoice(
                        title: "Also require a minimum number of homes",
                        detail: "Both minimums have to be met.",
                        isBox: true,
                        isOn: model.draft.conditions.alsoHomes
                    ) { model.draft.conditions.alsoHomes.toggle() }
                        .accessibilityIdentifier("crewDay.form.alsoHomes")
                }
                if model.tripField == "worth.min_proceeds_cents" { CrewDayProblemNote(text: model.problem) }
            }
        }
        if model.can("min_homes"), model.draft.capacity >= 2, model.draft.conditions.needsHomes {
            CrewDayPicker(
                label: "Homes you need",
                choices: (2...model.draft.capacity).map { ($0, "\($0)") },
                selection: $model.draft.minHomes,
                identifier: "crewDay.form.minimum"
            )
            if model.can("decide_by"), !model.draft.conditions.asksProceeds { CrewDayDateBox(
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
    /// As many places as fit into the free time, never more than usual, until the crew picks a number itself.
    func fillPlaces() {
        guard isGap, !hasPickedPlaces, nextRoute?.capacity == nil, draft.date != nil, let fits else { return }
        let most = max(list?.limits.capacity ?? draft.capacity, 1)
        let places = min(usual?.capacity ?? Draft().capacity, most, max(fits, 1))
        if places != draft.capacity { draft.capacity = places }
    }
}

/// The same private route limits are available for a day, a template or an offer.
struct CrewDayTripFields: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        FormFieldGroup("Private trip conditions") {
            CrewDayWords(text: "Optional. Leave a limit blank to keep the full route available. You still decide about each offer.")
            CrewDayTextBox(
                label: "Most stops",
                text: $model.draft.conditions.stops,
                hint: "Up to \(model.draft.capacity).",
                keyboard: .numberPad,
                identifier: "crewDay.form.maxStops"
            )
            CrewDayTextBox(
                label: "Minutes for the whole route",
                text: $model.draft.conditions.minutes,
                hint: "At least 15, within your available time.",
                keyboard: .numberPad,
                identifier: "crewDay.form.routeMinutes"
            )
            CrewDayTextBox(
                label: "Minutes between homes",
                text: $model.draft.conditions.travel,
                hint: "Include these in the whole route.",
                keyboard: .numberPad,
                identifier: "crewDay.form.travelMinutes"
            )
            if !model.fixedPrices.isEmpty { choices }
            if model.tripField != nil { CrewDayProblemNote(text: model.problem) }
            if model.draft.conditions.hasTerms || model.saved?.hasTripConditions == true || model.usual?.worth != nil {
                CrewDayQuietButton(title: "Remove trip conditions") {
                    model.draft.conditions = CrewDayTripDraft()
                    model.draft.conditions.removed = true
                    if model.draft.capacity < 2 { model.draft.isConditional = false }
                }
                .accessibilityIdentifier("crewDay.form.removeConditions")
            }
            if model.draft.conditions.removed && !model.draft.conditions.hasTerms {
                CrewDayWords(text: "The trip conditions will be removed when you save.", isQuiet: true)
            }
        }
        .id("crewDay.form.conditions")
    }

    @ViewBuilder private var choices: some View {
        if model.asksStories {
            CrewDayField(label: "Limit the stories you take", hint: "Leave all unchecked for any covered height.", isGroup: true) {
                ForEach(1...3, id: \.self) { count in
                    CrewDayChoice(
                        title: count == 1 ? "One story" : "\(count) stories",
                        isBox: true,
                        isOn: model.draft.conditions.stories.contains(count)
                    ) {
                        if !model.draft.conditions.stories.insert(count).inserted { model.draft.conditions.stories.remove(count) }
                    }
                }
            }
        }
        CrewDayField(label: "Limit the fixed prices you take", hint: "Leave all unchecked for all fixed prices.", isGroup: true) {
            ForEach(model.fixedPrices) { price in
                CrewDayChoice(
                    title: price.label,
                    aside: price.priceCents.map(CrewDayMoney.text),
                    isBox: true,
                    isOn: model.draft.conditions.prices.contains(price.id)
                ) {
                    model.draft.conditions.needsPrices = false
                    if !model.draft.conditions.prices.insert(price.id).inserted { model.draft.conditions.prices.remove(price.id) }
                }
            }
        }
        if !model.draft.conditions.prices.isEmpty || model.draft.conditions.needsPrices {
            CrewDayQuietButton(title: "Use all fixed prices") {
                model.draft.conditions.prices.removeAll()
                model.draft.conditions.needsPrices = false
            }
        }
    }
}
