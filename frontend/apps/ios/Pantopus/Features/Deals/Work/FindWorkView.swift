//
//  FindWorkView.swift
//  Pantopus
//
//  "Find work with Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 77A): the goal in one line, one of the levels, a few
//  rules, the rest behind one closed row, and the whole permission before the button. On a big screen what the helper sets and what
//  Pantopus may do stand side by side.
//

import SwiftUI

/// Where "Find work for me" leads: the form, then the search it started, in its place.
struct FindWorkScreen: View {
    let onBack: @MainActor () -> Void
    @State private var found: String?

    var body: some View {
        if let found {
            DealPageView(id: found, onBack: onBack)
        } else {
            FindWorkView(onBack: onBack) { found = $0 }
        }
    }
}

struct FindWorkView: View {
    @State private var model: FindWorkModel
    @State private var editsTimes = false
    @Environment(\.dynamicTypeSize) private var typeSize
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    /// The search is on, with its id.
    private let onFound: (String) -> Void

    init(
        model: FindWorkModel = FindWorkModel(),
        isSheet: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onFound: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onFound = onFound
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isSheet {
                DealSheetBar(title: model.isChange ? "Change search" : "Find work with Pantopus", isBusy: model.isSaving) { onBack() }
            } else {
                DealTopBar(title: "Find work with Pantopus", onBack: onBack)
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
            .bringsRefusalIntoSight(model.refusal)
            .bringsProblemIntoSight(model.stoppedAt)
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .task(id: model.readBackKey) { await model.readBack() }
        .sheet(isPresented: $editsTimes) {
            AvailabilitySheet(windows: model.terms.windows, until: DealTimes.date(model.terms.until), zone: model.zone) { windows, until in
                model.terms.windows = windows
                model.terms.until = until.map(DealTimes.iso)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("findWork")
    }

    private var form: some View {
        WideColumns {
            jobs.placeColumn(.leading, order: 0)
            permission.placeColumn(.trailing, order: 1)
        }
    }

    private var jobs: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let changed = model.changedElsewhere {
                DealCard(title: changed, tone: .warning, identifier: "findWork.changed").id(DealProblemPlace.changedElsewhere)
            }
            DealGoal(
                title: model.goalTitle,
                line: model.isGoalOpen ? nil : model.goalLine,
                problem: model.isGoalOpen ? nil : model.problems["radius_miles"] ?? model.problems["until"],
                isOpen: model.isGoalOpen,
                identifier: "findWork.goal",
                onToggle: {
                    Keyboard.close()
                    withAnimation(.easeInOut(duration: 0.2)) { model.isGoalOpen.toggle() }
                },
                content: { goal }
            )
            if model.levels.count > 1 {
                DealLevels(
                    choices: model.levels,
                    chosen: model.level,
                    identifier: "findWork",
                    verifyBack: model.ruleId.map(IdentityCheckBack.deal) ?? .findWork,
                    onVerified: { await model.readVerified() },
                    onChoose: { level in
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { model.level = level }
                    }
                )
            }
            DealOverline(text: "Your rules")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealAmountRow(
                    label: "Minimum net rate",
                    placeholder: "None",
                    text: $model.rate,
                    unit: " / hour",
                    problem: model.problems["min_net_cents_per_hour"],
                    identifier: "findWork.rate"
                )
                .id("findWork.at.min_net_cents_per_hour")
                if model.level == .negotiate {
                    PlaceRowDivider()
                    FindWorkFirstOffer(model: model)
                }
                if model.level == .handle {
                    PlaceRowDivider()
                    FindWorkJobs(model: model)
                }
                if model.level != .assist {
                    if !model.coversOptions.isEmpty {
                        PlaceRowDivider()
                        FindWorkCovers(model: model, onToggle: toggle)
                    }
                }
            }
            DealAdjust(
                line: model.permission?.adjustLine,
                isFresh: model.isReadBack,
                isOpen: $model.isAdjusting,
                identifier: "findWork"
            ) { preferences }
            FindWorkLearning(model: model)
        }
        .padding(.bottom, Spacing.s3)
    }

    /// The kinds of work, how far and when.
    private var goal: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            categories.id("findWork.at.categories")
            PlaceRowDivider()
            radius.id("findWork.at.radius_miles")
            PlaceRowDivider()
            DealRow(
                label: "Available",
                value: model.windowsText,
                problem: model.problems["windows"] ?? model.problems["until"],
                opens: true,
                identifier: "findWork.available"
            ) { editTimes() }
                .id(model.problems["windows"] == nil ? "findWork.at.until" : "findWork.at.windows")
        }
    }

    private var preferences: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.level != .assist { FindWorkNegotiate(model: model, onToggle: toggle) }
            DealOverline(text: "Travel estimates")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                minutes("Round-trip time allowance", $model.terms.tripMinutes, row: .trip, identifier: "findWork.trip")
                    .modifier(RestsWhile(isOff: !model.usesEstimates))
                    .id("findWork.at.trip_minutes")
                if let words = model.problems["trip_minutes"] {
                    Text(words)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.warning)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, Spacing.s2)
                }
                PlaceRowDivider()
                DealAmountRow(label: "Cost per mile", placeholder: "$0", text: $model.perMile, identifier: "findWork.perMile")
                    .modifier(RestsWhile(isOff: !model.usesEstimates))
                PlaceRowDivider()
                minutes("Time between jobs", $model.terms.bufferMinutes, row: .buffer, identifier: "findWork.buffer")
            }
            DealCard(
                title: "Use my estimates",
                line: "Start with twice the straight-line distance. I can edit the trip before I bid.",
                isChosen: model.usesEstimates,
                identifier: "findWork.estimates"
            ) {
                Keyboard.close()
                model.usesEstimates.toggle()
            }
        }
    }

    private var permission: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let words = model.permission {
                DealAllows(words: words, isFresh: model.isReadBack, identifier: "findWork")
            } else if model.refusal == nil {
                DealSkeleton(rows: 3)
            }
            if let words = model.refusal, model.needsPayouts {
                GigOfferRefusal(words: words, needsPayouts: true).id(RefusalInSight.place)
            } else if let words = model.refusal {
                DealCard(
                    title: words,
                    tone: .warning,
                    opens: model.existing != nil,
                    identifier: "findWork.refusal",
                    action: model.existing.map { id in { onFound(id) } }
                )
                .id(RefusalInSight.place)
                if !model.isReadBack, model.existing == nil {
                    DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "findWork.readAgain") {
                        Task { await model.readBack() }
                    })
                }
            }
            buttons
        }
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Categories",
                value: model.categoriesText,
                problem: model.problems["categories"],
                opens: true,
                isOpen: model.open == .categories,
                identifier: "findWork.categories"
            ) { toggle(.categories) }
            if model.open == .categories {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 140), alignment: .leading)]) {
                    ForEach(GigComposeCategory.allCases.filter { $0 != .other }, id: \.self) { category in
                        DealTickRow(
                            title: category.backendLabel,
                            isOn: model.terms.categories.contains(category.backendLabel),
                            identifier: "findWork.category.\(category.rawValue)"
                        ) { model.toggle(category.backendLabel) }
                    }
                }
                .padding(.bottom, Spacing.s2)
            }
        }
    }

    private var radius: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Within",
                value: model.radiusText,
                problem: model.problems["radius_miles"],
                opens: true,
                isOpen: model.open == .radius,
                identifier: "findWork.radius"
            ) { toggle(.radius) }
            if model.open == .radius {
                DealStepper(
                    label: "Within",
                    value: $model.terms.radiusMiles,
                    range: 1...50,
                    identifier: "findWork.radius.stepper"
                ) { "\(FindWorkModel.miles($0)) from your home" }
            }
        }
    }

    private func minutes(_ label: String, _ value: Binding<Int>, row: FindWorkModel.Row, identifier: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: label,
                value: "\(value.wrappedValue) min",
                opens: true,
                isOpen: model.open == row,
                identifier: identifier
            ) { toggle(row) }
            if model.open == row {
                DealStepper(label: label, value: value, range: 0...480, step: 5, identifier: "\(identifier).stepper") { "\($0) min" }
            }
        }
    }

    private func toggle(_ row: FindWorkModel.Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { model.open = model.open == row ? nil : row }
    }

    private func editTimes() {
        Keyboard.close()
        editsTimes = true
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: model.isChange ? "Use these instructions" : model.repeating.isOn ? "Start repeating" : "Start looking",
                isEnabled: NetworkMonitor.shared.isOnline && model.isReadBack,
                isBusy: model.isSaving,
                identifier: "findWork.find"
            ) {
                Keyboard.close()
                Task { if let id = await model.save() { onFound(id) } }
            },
            quiet: DealAct(title: model.isChange ? "Leave it as it is" : "Not now", identifier: "findWork.notNow") { onBack() },
            why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
            isInline: true
        )
    }
}

/// When the helper is free, and until when Pantopus looks.
struct AvailabilitySheet: View {
    /// Hours on their own card; each keeps its place while another is taken away.
    private struct Slot: Identifiable {
        let id = UUID()
        var window: HelperTerms.Window
    }

    @State private var slots: [Slot]
    @State private var until: Date
    private let opened: [HelperTerms.Window]
    private let openedUntil: Date
    /// The clock at their home.
    private let zone: TimeZone
    private let onSave: ([HelperTerms.Window], Date?) -> Void
    @Environment(\.dismiss) private var dismiss

    init(windows: [HelperTerms.Window], until: Date?, zone: TimeZone, onSave: @escaping ([HelperTerms.Window], Date?) -> Void) {
        let end = until ?? Date().addingTimeInterval(14 * 24 * 3600)
        _slots = State(initialValue: windows.map { Slot(window: $0) })
        _until = State(initialValue: end)
        opened = windows
        openedUntil = end
        self.zone = zone
        self.onSave = onSave
    }

    private var windows: [HelperTerms.Window] {
        slots.map(\.window)
    }

    private var isTouched: Bool {
        windows != opened || until != openedUntil
    }

    private var isRight: Bool {
        !windows.isEmpty && windows.allSatisfy { !$0.days.isEmpty && $0.from < $0.to }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your availability") { dismiss() }
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach($slots) { $slot in
                        HoursFields(
                            window: $slot.window,
                            onRemove: slots.count > 1 ? { slots.removeAll { $0.id == slot.id } } : nil,
                            identifier: "availability.\(slots.firstIndex { $0.id == slot.id } ?? 0)"
                        )
                        .dealBox()
                    }
                    if slots.count < 7 {
                        Button { slots.append(Slot(window: HelperTerms.Window(days: [], from: "09:00", to: "17:00"))) } label: {
                            Text("Add another time")
                                .scaledFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("availability.add")
                    }
                    DealOverline(text: "Stop looking")
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        DatePicker("Until", selection: $until, in: range, displayedComponents: .date)
                            .scaledFont(15)
                            .tint(Theme.Color.primary600)
                            .environment(\.timeZone, zone)
                            .environment(\.calendar, DealTimes.calendar(zone))
                            .padding(.vertical, Spacing.s2)
                            .accessibilityIdentifier("availability.until")
                    }
                    DealNote(text: "Times are by the clock at your home. A search lasts 60 days at most, and never renews itself.")
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            DealBottomBar(primary: DealAct(title: "Done", isEnabled: isRight, identifier: "availability.done") {
                // Untouched, the server's own hour of that day stands.
                let evening = DealTimes.calendar(zone).date(bySettingHour: 21, minute: 0, second: 0, of: until)
                onSave(windows, until == openedUntil ? openedUntil : evening)
                dismiss()
            })
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(isTouched)
        .closesOnEscape(enabled: !isTouched) { dismiss() }
        .cardIdealHeight(560)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("availability")
    }

    private var range: ClosedRange<Date> {
        let first = min(Date(), until)
        return first...max(Date().addingTimeInterval(59 * 24 * 3600), until)
    }
}

/// A row that isn't counted now: it keeps what it says.
private struct RestsWhile: ViewModifier {
    let isOff: Bool

    func body(content: Content) -> some View {
        content
            .opacity(isOff ? 0.45 : 1)
            // Not `disabled`, which would make a button's words paler than a field's.
            .allowsHitTesting(!isOff)
            .accessibilityHidden(isOff)
    }
}
