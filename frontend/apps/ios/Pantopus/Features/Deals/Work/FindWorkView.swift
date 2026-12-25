//
//  FindWorkView.swift
//  Pantopus
//
//  "Find work for me" (`docs/product/deal-agent/design-revision-2.html`, 09A): per-job preferences, once. Finding jobs
//  sends nothing: the helper opens one and decides. On a big screen "Which jobs fit?" and the travel numbers stand side by
//  side.
//

import SwiftUI

/// Where "Find work for me" leads: the form, then the search it started, in its place.
struct FindWorkScreen: View {
    let onBack: @MainActor () -> Void
    @State private var found: String?
    @State private var running: Running?

    /// Taken care of, to stop something there. Back from it, the search is read again.
    private struct Running: Hashable {}

    var body: some View {
        if let found {
            DealPageView(id: found, onBack: onBack)
        } else {
            FindWorkView(onBack: onBack, onSeeRunning: { running = Running() }, onFound: { found = $0 })
                .navigationDestination(item: $running) { _ in
                    AssistantRulesScreen { running = nil }
                        .readableColumn()
                        .toolbar(.hidden, for: .navigationBar)
                        .pushedPage("running")
                }
        }
    }
}

struct FindWorkView: View {
    @State private var model: FindWorkModel
    @State private var editsTimes = false
    @Environment(\.dynamicTypeSize) private var typeSize
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    private let onSeeRunning: @MainActor () -> Void
    /// The search is on, with its id.
    private let onFound: (String) -> Void

    init(
        model: FindWorkModel = FindWorkModel(),
        isSheet: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onSeeRunning: @escaping @MainActor () -> Void = {},
        onFound: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onSeeRunning = onSeeRunning
        self.onFound = onFound
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isSheet {
                DealSheetBar(title: "Change search", isBusy: model.isSaving) { onBack() }
            } else {
                DealTopBar(title: "Find work for me", onBack: onBack)
            }
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton(rows: 6)
                    case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
                    case let .full(words):
                        DealUnread(words: words, instead: seeRunning) { await model.read() }.padding(.top, Spacing.s10)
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
            // What it may do is read before it is allowed: then the buttons stand under it.
            if model.stage == .ready, model.level != .negotiate { buttons }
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

    private var seeRunning: DealAct {
        DealAct(title: "See what\u{2019}s running", identifier: "findWork.running", run: onSeeRunning)
    }

    private var form: some View {
        WideColumns {
            jobs.placeColumn(.leading, order: 0)
            travel.placeColumn(.trailing, order: 1)
        }
    }

    private var jobs: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.levels.count > 1 {
                DealHeading(text: "What can I do for you?")
                DealLevels(choices: model.levels, chosen: model.level, identifier: "findWork") { level in
                    Keyboard.close()
                    withAnimation(.easeInOut(duration: 0.2)) { model.level = level }
                }
            }
            DealHeading(text: "Which jobs fit?")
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
                PlaceRowDivider()
                DealAmountRow(
                    label: "Minimum net rate",
                    placeholder: "None",
                    text: $model.rate,
                    unit: " / hour",
                    problem: model.problems["min_net_cents_per_hour"],
                    identifier: "findWork.rate"
                )
                .id("findWork.at.min_net_cents_per_hour")
            }
        }
        .padding(.bottom, Spacing.s3)
    }

    private var travel: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Travel estimates")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                minutes("Round-trip time allowance", $model.terms.tripMinutes, row: .trip, identifier: "findWork.trip")
                    .modifier(RestsWhile(isOff: !model.usesEstimates))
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
            if model.level == .negotiate {
                FindWorkNegotiate(model: model, onToggle: toggle)
            } else {
                DealNote(text: model.endsText).accessibilityIdentifier("findWork.ends")
                DealNote(text: "Nobody sees this search, your minimum or your travel numbers.")
            }
            if let words = model.refusal {
                DealCard(
                    title: words,
                    tone: .warning,
                    opens: model.existing != nil,
                    identifier: "findWork.refusal",
                    action: model.existing.map { id in { onFound(id) } }
                )
                .id(RefusalInSight.place)
            }
            if model.level == .negotiate { buttons }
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
                title: "Find matching jobs",
                isEnabled: NetworkMonitor.shared.isOnline && (model.level != .negotiate || model.isReadBack),
                isBusy: model.isSaving,
                identifier: "findWork.find"
            ) {
                Keyboard.close()
                Task { if let id = await model.save() { onFound(id) } }
            },
            quiet: DealAct(title: "Edit availability", identifier: "findWork.editAvailability") { editTimes() },
            isInline: model.level == .negotiate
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
                        AvailabilityWindow(
                            window: $slot.window,
                            onRemove: slots.count > 1 ? { slots.removeAll { $0.id == slot.id } } : nil,
                            identifier: "availability.\(slots.firstIndex { $0.id == slot.id } ?? 0)"
                        )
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

private struct AvailabilityWindow: View {
    @Binding var window: HelperTerms.Window
    let onRemove: (() -> Void)?
    let identifier: String
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 64 : 40), spacing: 6)], spacing: 6) {
                ForEach(1...7, id: \.self) { day in
                    let isOn = window.days.contains(day)
                    Button {
                        window.days = isOn ? window.days.filter { $0 != day } : (window.days + [day]).sorted()
                    } label: {
                        Text(Self.names[day - 1].prefix(1))
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .background(isOn ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                            .contentShape(Capsule())
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Self.names[day - 1])
                    .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("\(identifier).day.\(day)")
                }
            }
            DatePicker("From", selection: time(\.from), displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("\(identifier).from")
            DatePicker("To", selection: time(\.to), displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("\(identifier).to")
            if window.from >= window.to {
                Text("A day has to end after it starts. For a night, add two times.")
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let onRemove {
                Button(action: onRemove) {
                    Text("Remove this time")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("\(identifier).remove")
            }
        }
        .scaledFont(15)
        .tint(Theme.Color.primary600)
        .dealBox()
    }

    private func time(_ key: WritableKeyPath<HelperTerms.Window, String>) -> Binding<Date> {
        Binding(
            get: { FindWorkModel.clock(window[keyPath: key]) ?? Date() },
            set: { window[keyPath: key] = FindWorkModel.text(clock: $0) }
        )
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
