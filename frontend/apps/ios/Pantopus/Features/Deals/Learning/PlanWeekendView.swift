//
//  PlanWeekendView.swift
//  Pantopus
//
//  "Plan my weekend" (`docs/product/deal-agent/16-learning-screens.html`, 74A): the goal and the hours, then a helper's own terms, and the
//  whole of what it may do before the button. On a big screen what they say and what it may do stand side by side.
//

import SwiftUI

/// Where "Plan my weekend" leads: the form, then the schedule it built, in its place.
struct PlanWeekendScreen: View {
    let onBack: @MainActor () -> Void
    @State private var built: String?

    var body: some View {
        if let built {
            DealPageView(id: built, onBack: onBack)
        } else {
            PlanWeekendView(model: PlanWeekendModel(), onBack: onBack) { built = $0 }
        }
    }
}

struct PlanWeekendView: View {
    @State private var model: PlanWeekendModel
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    /// The plan is on, with its id.
    private let onBuilt: (String) -> Void
    @State private var seesRunning = false

    init(
        model: PlanWeekendModel,
        isSheet: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onBuilt: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onBuilt = onBuilt
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isSheet {
                DealSheetBar(title: "Change preferences", isBusy: model.reader.isSaving) { onBack() }
            } else {
                DealTopBar(title: "Plan my weekend", onBack: onBack)
            }
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton(rows: 6)
                    case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
                    case let .full(words): DealUnread(words: words, isFull: true) { await model.read() }.padding(.top, Spacing.s10)
                    case .ready: form
                    }
                }
                .wideColumnsMargins()
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s8)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.reader.refusal)
            .bringsProblemIntoSight(model.stoppedAt)
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .task(id: model.readBackKey) {
            if let terms = model.readBackKey { await model.reader.readBack(terms) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planWeekend")
    }

    private var form: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let changed = model.changedElsewhere {
                    DealCard(title: changed, tone: .warning, identifier: "planWeekend.changed").id(DealProblemPlace.changedElsewhere)
                }
                if let planned = model.planned {
                    DealCard(
                        title: "You already have a weekend plan.",
                        line: "Open it, or plan another weekend here.",
                        tone: .info,
                        opens: true,
                        identifier: "planWeekend.planned"
                    ) { onBuilt(planned) }
                }
                if model.needsHome { PlanWeekendNeedsHome() }
                DealHeading(text: "How much do you want to earn?")
                PlanWeekendFields(model: model)
                LearningInSheet(
                    uses: model.reader.seen?.uses ?? [],
                    suggestion: model.reader.seen?.suggestion,
                    onAnswered: { model.took($0, $1) },
                    onChanged: { model.readAnew() },
                    rest: { EmptyView() }
                )
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            permission.placeColumn(.trailing, order: 1)
        }
    }

    // MARK: What it may do

    private var permission: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealCard(
                title: "Suggest a schedule",
                line: "Include fees, your travel allowance and supplies. Ask before booking each job.",
                tone: .info,
                identifier: "planWeekend.suggests"
            )
            if let seen = model.reader.seen {
                DealAllows(words: DealPermission(seen), isFresh: model.isReadBack, identifier: "planWeekend")
            }
            ForEach(model.otherProblems, id: \.self) { DealCard(title: $0, tone: .warning, identifier: "planWeekend.problem") }
            if let words = model.reader.refusal { refusal(words) }
            DealBottomBar(
                primary: DealAct(
                    title: model.isChange ? "Save and plan again" : "Build my weekend",
                    isEnabled: NetworkMonitor.shared.isOnline && model.isReadBack,
                    isBusy: model.reader.isSaving,
                    identifier: "planWeekend.build"
                ) {
                    Keyboard.close()
                    Task { if let id = await model.save() { onBuilt(id) } }
                },
                quiet: model.isChange
                    ? DealAct(title: "Leave it as it is", identifier: "planWeekend.notNow") { onBack() }
                    : DealAct(title: "Change preferences", identifier: "planWeekend.fields") { model.showFields() },
                why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
                isInline: true
            )
        }
    }

    private func refusal(_ words: String) -> some View {
        VStack(spacing: Spacing.s2) {
            DealCard(
                title: words,
                tone: .warning,
                opens: model.reader.existing != nil,
                identifier: "planWeekend.refusal",
                action: model.reader.existing.map { id in { onBuilt(id) } }
            )
            if model.reader.isFull {
                DealQuietButton(act: DealAct(title: DealWords.seeRunning, identifier: "planWeekend.running") { seesRunning = true })
                    .showsWhatRuns($seesRunning) { await model.reader.readBack(model.terms) }
            } else if !model.isReadBack, model.reader.existing == nil {
                DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "planWeekend.readAgain") {
                    Task { await model.reader.readBack(model.terms) }
                })
            }
        }
        .id(RefusalInSight.place)
    }
}

/// The goal, the hours and the terms, each opening in its place.
private struct PlanWeekendFields: View {
    @Bindable var model: PlanWeekendModel
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            amount("Target after costs", $model.target, field: "plan.target_cents", placeholder: "Say how much", isStrong: true)
            PlaceRowDivider()
            weekend
            PlaceRowDivider()
            ForEach(PlanWeekendModel.Day.allCases, id: \.self) { day in
                PlanWeekendDay(model: model, day: day)
                PlaceRowDivider()
            }
            categories
        }
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            stepped("Distance", $model.terms.radiusMiles, .radius, 1...50) { "Up to \($0) mi" }
            PlaceRowDivider()
            amount("Minimum net rate", $model.rate, field: "min_net_cents_per_hour", placeholder: "None", unit: " / hour")
            PlaceRowDivider()
            stepped("Between jobs", $model.terms.bufferMinutes, .buffer, 0...480, step: 5) { "At least \($0) min" }
            PlaceRowDivider()
            stepped("Maximum jobs", mostJobs, .most, 1...6) { "\($0)" }
            PlaceRowDivider()
            stepped("Round trip", $model.terms.tripMinutes, .trip, 0...480, step: 5) { "\($0) min" }
            PlaceRowDivider()
            amount("Cost per mile", $model.perMile, field: "cents_per_mile", placeholder: "$0")
        }
    }

    private var mostJobs: Binding<Int> {
        Binding(get: { model.terms.plan?.mostJobs ?? 4 }, set: { model.terms.plan?.mostJobs = $0 })
    }

    private var weekend: some View {
        Menu {
            Picker("Weekend", selection: Binding(
                get: { model.terms.plan?.weekendOf ?? "" },
                set: { model.terms.plan?.weekendOf = $0 }
            )) {
                ForEach(model.weekends, id: \.self) { Text(PlanWeekendModel.text(weekend: $0)).tag($0) }
            }
        } label: {
            DealRow(label: "Weekend", value: model.weekendText, problem: model.problem("plan.weekend_of"), opens: true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .id("planWeekend.at.plan.weekend_of")
        .accessibilityIdentifier("planWeekend.weekend")
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Categories",
                value: model.terms.categories.isEmpty ? "Choose" : model.terms.categories.joined(separator: " · "),
                problem: model.problem("categories"),
                opens: true,
                isOpen: model.open == .categories,
                identifier: "planWeekend.categories"
            ) { model.toggle(.categories) }
            if model.open == .categories {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 140), alignment: .leading)]) {
                    ForEach(GigComposeCategory.allCases.filter { $0 != .other }, id: \.self) { category in
                        DealTickRow(
                            title: category.backendLabel,
                            isOn: model.terms.categories.contains(category.backendLabel),
                            identifier: "planWeekend.category.\(category.rawValue)"
                        ) { model.toggle(category.backendLabel) }
                    }
                }
                .padding(.bottom, Spacing.s2)
            }
        }
        .id("planWeekend.at.categories")
    }

    private func amount(
        _ label: String,
        _ text: Binding<String>,
        field: String,
        placeholder: String,
        unit: String? = nil,
        isStrong: Bool = false
    ) -> some View {
        DealAmountRow(
            label: label,
            placeholder: placeholder,
            text: text,
            isStrong: isStrong,
            unit: unit,
            problem: model.problem(field),
            identifier: "planWeekend.\(field)"
        )
        .id("planWeekend.at.\(field)")
    }

    private func stepped(
        _ label: String,
        _ value: Binding<Int>,
        _ row: PlanWeekendModel.Row,
        _ range: ClosedRange<Int>,
        step: Int = 1,
        text: @escaping (Int) -> String
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: label,
                value: text(value.wrappedValue),
                // Without a home it is said once, above.
                problem: row == .radius && model.needsHome ? nil : model.problem(row.field),
                opens: true,
                isOpen: model.open == row,
                identifier: "planWeekend.\(row.field)"
            ) { model.toggle(row) }
            if model.open == row {
                DealStepper(
                    label: label,
                    value: value,
                    range: range,
                    step: step,
                    identifier: "planWeekend.\(row.field).stepper",
                    text: text
                )
            }
        }
        .id("planWeekend.at.\(row.field)")
    }
}

/// One of the two days: its hours, or not that day.
private struct PlanWeekendDay: View {
    let model: PlanWeekendModel
    let day: PlanWeekendModel.Day

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealRow(
                label: day.name,
                value: model.windowText(day),
                problem: problem,
                opens: true,
                isOpen: model.open == day.row,
                identifier: "planWeekend.\(day.name.lowercased())"
            ) { model.toggle(day.row) }
            if model.open == day.row { hours }
        }
        .id(day == .saturday ? "planWeekend.at.windows" : "planWeekend.sunday")
    }

    /// Both days free is said once; hours that can't be, at their own day.
    private var problem: String? {
        if let window = model.window(day), window.from >= window.to { return model.problem("windows") }
        return model.terms.windows.isEmpty && day == .saturday ? model.problem("windows") : nil
    }

    private var hours: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let window = model.window(day) {
                DatePicker("From", selection: time(window, \.from), displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("planWeekend.\(day.name.lowercased()).from")
                DatePicker("To", selection: time(window, \.to), displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("planWeekend.\(day.name.lowercased()).to")
            }
            Button { model.set(model.window(day) == nil ? day.usual : nil, on: day) } label: {
                Text(model.window(day) == nil ? "Add \(day.name)" : "Not this day")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("planWeekend.\(day.name.lowercased()).toggle")
        }
        .scaledFont(15)
        .tint(Theme.Color.primary600)
        .padding(.bottom, Spacing.s2)
    }

    private func time(_ window: HelperTerms.Window, _ key: WritableKeyPath<HelperTerms.Window, String>) -> Binding<Date> {
        Binding(
            get: { FindWorkModel.clock(window[keyPath: key]) ?? Date() },
            set: { date in
                var next = window
                next[keyPath: key] = FindWorkModel.text(clock: date)
                model.set(next, on: day)
            }
        )
    }
}

/// Without a home there is nothing to count the distance from.
private struct PlanWeekendNeedsHome: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    var body: some View {
        VStack(spacing: Spacing.s3) {
            DealCard(
                title: "Add your home to plan near it.",
                line: "The distance is counted from your home. Nobody sees it.",
                tone: .warning,
                identifier: "planWeekend.noHome"
            )
            if let rootTabs {
                DecisionButton(act: Decision.Act(
                    id: "home", title: rootTabs.hasHome ? "Verify your home" : "Add your home", style: .outlined
                )) { rootTabs.openHomeToVerify() }
                    .accessibilityIdentifier("planWeekend.addHome")
            }
        }
    }
}
