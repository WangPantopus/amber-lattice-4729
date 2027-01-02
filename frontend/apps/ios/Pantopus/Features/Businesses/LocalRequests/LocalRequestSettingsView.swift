//
//  LocalRequestSettingsView.swift
//  Pantopus
//
//  "Local requests" (`LocalRequestSettingsModel`), from Hours & booking and from the business's Quotes: whether new public
//  tasks that fit are shown to it, which work, how far, how many a day and the smallest job. While it rests, only until
//  when. On a wide window in two columns. Mirrors Android `LocalRequestSettingsScreen`.
//

import SwiftUI

struct LocalRequestSettingsView: View {
    @State private var model: LocalRequestSettingsModel
    @State private var asksToDiscard = false
    @State private var showsExample = false
    @State private var isPausing = false
    let onBack: @MainActor () -> Void
    /// The business's page, its places, its catalog and its record.
    let onOpen: @MainActor (HubRoute) -> Void

    init(businessId: String, onBack: @escaping @MainActor () -> Void, onOpen: @escaping @MainActor (HubRoute) -> Void) {
        _model = State(initialValue: LocalRequestSettingsModel(businessId: businessId))
        self.onBack = onBack
        self.onOpen = onOpen
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Local requests") { if model.isDirty { asksToDiscard = true } else { onBack() } }
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("localRequests")
        .task { await model.load() }
        .dispatchToast($model.toast)
        .swipeBackDisabled(model.isDirty)
        .discardQuestion(isPresented: $asksToDiscard, discard: onBack)
        .sheet(isPresented: $showsExample) { LocalRequestExampleSheet { showsExample = false } }
        .sheet(isPresented: $isPausing) {
            LocalRequestPauseSheet { isPausing = false } onPick: { pause in
                isPausing = false
                Task { await model.pause(until: pause) }
            }
        }
        .sheet(item: $model.needsLicense) { kind in
            LocalRequestLicenseSheet(kind: kind.label) { model.needsLicense = nil } onAdd: {
                model.needsLicense = nil
                onOpen(.businessFile(businessId: model.businessId))
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ScrollView {
                WideColumns {
                    Shimmer(height: 260, cornerRadius: Radii.lg)
                        .placeColumn(.leading, order: 0)
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            .wideColumnsScreen()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading local requests")
        case .unavailable:
            EmptyState(icon: .info, headline: "Not available yet", subcopy: "This isn\u{2019}t available yet.")
                .centeredClearOfFold()
        case .forbidden:
            EmptyState(
                icon: .lock,
                headline: "Local requests",
                subcopy: "You don\u{2019}t have permission to send quotes for this business."
            )
            .centeredClearOfFold()
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn\u{2019}t load this",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .centeredClearOfFold()
        case .loaded:
            if let saved = model.saved, let draft = model.draft {
                if saved.on, saved.paused { resting(saved) } else { settings(saved, draft) }
            }
        }
    }

    // MARK: - On or off

    private func settings(_ saved: LocalRequestSettingsDTO, _ draft: LocalRequestSettingsModel.Draft) -> some View {
        ScrollView {
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let need = LocalRequestNeed.first(of: saved.needs) { needsPanel(need) }
                    switchPanel(draft)
                    workPanel(saved, draft)
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    limitsPanel(saved, draft)
                    problem
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .disabled(model.isSaving)
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            LocalRequestBar {
                PrimaryButton(title: "Save", isLoading: model.isSaving, isEnabled: model.canSave) {
                    Keyboard.close()
                    await model.save()
                }
                .accessibilityIdentifier("localRequests.save")
                HStack(spacing: Spacing.s2) {
                    GhostButton(title: "See an example") { showsExample = true }
                        .accessibilityIdentifier("localRequests.example")
                    if saved.on {
                        GhostButton(title: "Pause", isEnabled: !model.isDirty && !model.isSaving) { isPausing = true }
                            .accessibilityIdentifier("localRequests.pause")
                    }
                }
            }
        }
        .wideColumnsScreen()
    }

    private func needsPanel(_ need: LocalRequestNeed) -> some View {
        DispatchPanel(identifier: "localRequests.needs") {
            DispatchNote(text: need.words, icon: .info)
            if let link = need.link {
                GhostButton(title: link.title) { onOpen(link.route(model.businessId)) }
                    .accessibilityIdentifier("localRequests.needs.open")
            }
        }
    }

    private func switchPanel(_ draft: LocalRequestSettingsModel.Draft) -> some View {
        DispatchPanel(identifier: "localRequests.switchPanel") {
            Toggle(isOn: Binding(get: { draft.isOn }, set: { on in model.change { $0.isOn = on } })) {
                LocalRequestHeading(
                    title: "Show me matching local tasks",
                    line: "Up to \(draft.perDay) in 24 hours. They wait for you in Quotes."
                )
            }
            .tint(Theme.Color.primary600)
            .accessibilityIdentifier("localRequests.switch")
        }
    }

    private func workPanel(_ saved: LocalRequestSettingsDTO, _ draft: LocalRequestSettingsModel.Draft) -> some View {
        DispatchPanel(identifier: "localRequests.work") {
            LocalRequestHeading(title: "Work you want", line: "Up to \(saved.options.maxKinds) kinds.")
            ClaimChipFlow(spacing: Spacing.s2) {
                ForEach(model.kinds) { kind in
                    LocalRequestChip(
                        label: kind.label,
                        isOn: draft.kinds.contains(kind.key),
                        needsLicense: !kind.available,
                        identifier: "localRequests.kind.\(kind.key)"
                    ) { model.toggle(kind) }
                }
            }
            if let lapsed = model.lapsed {
                DispatchNote(text: lapsed, icon: .alertCircle, tint: Theme.Color.warning)
                    .accessibilityIdentifier("localRequests.lapsed")
            }
            LocalRequestHeading(title: "How far")
                .padding(.top, Spacing.s1)
            ClaimChipFlow(spacing: Spacing.s2) {
                ForEach(saved.options.radiusMiles, id: \.self) { miles in
                    LocalRequestChip(
                        label: "\(miles) mi",
                        isOn: draft.miles == miles,
                        identifier: "localRequests.miles.\(miles)"
                    ) { model.change { $0.miles = miles } }
                }
            }
        }
    }

    private func limitsPanel(_ saved: LocalRequestSettingsDTO, _ draft: LocalRequestSettingsModel.Draft) -> some View {
        DispatchPanel(identifier: "localRequests.limits") {
            LocalRequestHeading(title: "How many in 24 hours")
            ClaimChipFlow(spacing: Spacing.s2) {
                ForEach(saved.options.perDay, id: \.self) { count in
                    LocalRequestChip(
                        label: "\(count)",
                        isOn: draft.perDay == count,
                        identifier: "localRequests.perDay.\(count)"
                    ) { model.change { $0.perDay = count } }
                }
            }
            LocalRequestHeading(title: "Smallest job", line: "Only for tasks with a set price. Nobody else sees this.")
                .padding(.top, Spacing.s1)
            PantopusTextField(
                "Amount",
                text: Binding(get: { draft.smallest }, set: { typed in model.change { $0.smallest = typed } }),
                placeholder: "Any",
                keyboardType: .decimalPad,
                identifier: "localRequests.smallest",
                leadingText: "$"
            )
        }
    }

    @ViewBuilder private var problem: some View {
        if let problem = model.problem {
            DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                .accessibilityIdentifier("localRequests.problem")
        }
    }

    // MARK: - While it rests

    private func resting(_ saved: LocalRequestSettingsDTO) -> some View {
        ScrollView {
            WideColumns {
                DispatchPanel(identifier: "localRequests.paused") {
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        Icon(.clock, size: 20, color: Theme.Color.appTextSecondary)
                            .accessibilityHidden(true)
                        LocalRequestHeading(
                            title: saved.pausedUntilText.map { "Paused until \($0)" } ?? "Local requests are paused",
                            line: LocalRequestPauseSheet.stays
                        )
                    }
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    DispatchPanel(identifier: "localRequests.until") {
                        LocalRequestHeading(title: "Until when?")
                        LocalRequestPauseChips(isOpenEnded: saved.pausedUntil == nil) { pause in
                            Task { await model.pause(until: pause) }
                        }
                    }
                    problem
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .disabled(model.isSaving)
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            LocalRequestBar {
                PrimaryButton(title: "Start again now", isLoading: model.isSaving) { await model.pause(until: nil) }
                    .accessibilityIdentifier("localRequests.resume")
            }
        }
        .wideColumnsScreen()
    }
}

/// What keeps tasks from being shown, and where to see to it.
private enum LocalRequestNeed: String {
    case publish
    case location
    case service
    case turnOnAgain = "turn_on_again"

    /// The first one this app knows: the server names them in the order to do them.
    static func first(of needs: [String]) -> Self? {
        needs.lazy.compactMap(Self.init(rawValue:)).first
    }

    var words: String {
        switch self {
        case .publish: "Publish your page first. Tasks are only shown to businesses people can look up."
        case .location: "Add a location first, so we know which tasks are near you."
        case .service: "Add a service you offer first."
        case .turnOnAgain:
            "Whoever turned this on can\u{2019}t send quotes here any more, so no new tasks are shown. Save to turn it on yourself."
        }
    }

    var link: (title: String, route: (String) -> HubRoute)? {
        switch self {
        case .publish: ("Open your profile", { .editBusinessPage(businessId: $0) })
        case .location: ("Add a location", { .businessLocations(businessId: $0) })
        case .service: ("Add a service", { .businessCatalog(businessId: $0) })
        case .turnOnAgain: nil
        }
    }
}
