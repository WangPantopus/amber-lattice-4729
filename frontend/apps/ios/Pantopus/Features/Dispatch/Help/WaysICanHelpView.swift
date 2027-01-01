//
//  WaysICanHelpView.swift
//  Pantopus
//
//  "Ways I Can Help" in Settings (Track A Sub-Wave 2B): everything off until the person turns it on, never listed or
//  shown to anyone. Pause, Free Local Favors & Lending, Paid Individual Help (only while it is on for them, and only
//  with a proven phone and payouts ready), quiet hours, and the requests sent to them privately. Saving shows what the
//  server kept.
//

import SwiftUI

struct WaysICanHelpView: View {
    @State private var model = WaysICanHelpModel()
    @State private var asksToDiscard = false
    /// "Set up payouts" was tapped with changes: Payments takes this page's place, so they would go too.
    @State private var asksBeforePayouts = false
    let onBack: @MainActor () -> Void
    /// Settings → Payments, for payouts.
    let onOpenPayouts: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Ways I Can Help") { if holdsChanges { asksToDiscard = true } else { onBack() } }
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("waysICanHelp")
        .task { await model.load() }
        .dispatchToast($model.toast)
        .swipeBackDisabled(holdsChanges)
        .discardQuestion(isPresented: $asksToDiscard, discard: onBack)
        .discardQuestion(isPresented: $asksBeforePayouts, discard: onOpenPayouts)
    }

    /// On a big screen the menu is one tap away: it, Back and "Set up payouts" ask before changes are dropped. A phone is
    /// as before.
    private var holdsChanges: Bool {
        WideLayout.isBigScreen && model.isDirty
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ScrollView {
                // The loaded page's columns where it has two.
                WideColumns {
                    Shimmer(height: 90, cornerRadius: Radii.lg)
                        .placeColumn(.leading, order: 0)
                    Shimmer(height: 200, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                }
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            .wideColumnsScreen()
        case .unavailable:
            EmptyState(icon: .info, headline: "Not available yet", subcopy: "Ways I Can Help isn't open for your account.")
                .frame(maxHeight: .infinity)
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your settings",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .frame(maxHeight: .infinity)
        case .loaded:
            loaded
        }
    }

    private var loaded: some View {
        ScrollView {
            // On a wide window: the note, pause, quiet hours and what was asked of you in one column, the two kinds of
            // help (what you'd do, how far, the rates) and why Save is off beside them. Elsewhere one column, in this
            // order, as on a phone.
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    DispatchNote(
                        text: "Only you see this. Nobody can look you up or see what you said yes to, "
                            + "and a request you pass on is never shown to anyone.",
                        icon: .lock
                    )
                    if !model.canHelp { needsPanel }
                    DispatchPanel(identifier: "waysICanHelp.pause") {
                        Toggle("Pause everything", isOn: $model.paused)
                            .scaledFont(15, weight: .medium)
                            .tint(Theme.Color.primary600)
                            .accessibilityIdentifier("waysICanHelp.paused")
                        DispatchNote(text: "While paused, nobody is asked to reach you.", icon: .pause)
                    }
                    .disabled(!model.canHelp)
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    WaysICanHelpPoolPanel(model: model, paidPool: false)
                    if model.saved?.showsPaid == true {
                        WaysICanHelpPoolPanel(model: model, paidPool: true) {
                            if holdsChanges { asksBeforePayouts = true } else { onOpenPayouts() }
                        }
                    }
                }
                // In one column the gap under Pause; beside it, level with the note.
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    quietPanel
                    if !model.invites.isEmpty { invitesPanel }
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 2)
                // Why Save is off: under the kinds of help it is usually about.
                if let problem = model.problem ?? model.blocker {
                    DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                        .accessibilityIdentifier("waysICanHelp.problem")
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 3)
                }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        .refreshable { await model.load() }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.isDirty {
                PrimaryButton(title: "Save", isLoading: model.isSaving, isEnabled: model.blocker == nil) { await model.save() }
                    .accessibilityIdentifier("waysICanHelp.save")
                    .padBottomActionWidth()
                    // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
                    .besideFold()
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                    .background(alignment: .top) {
                        Theme.Color.appSurface
                            .overlay(alignment: .top) { Divider() }
                            .ignoresSafeArea(edges: .bottom)
                    }
            }
        }
        // Where two columns fit, the window's whole width.
        .wideColumnsScreen()
    }

    /// Not a verified resident, or not confirmed as an adult yet: read-only, with the way on.
    private var needsPanel: some View {
        DispatchPanel(identifier: "waysICanHelp.needs") {
            let needs = model.saved?.needs ?? []
            if needs.contains("verified_home") {
                DispatchNote(text: "Verify your home first: only verified residents can help people near them.", icon: .home)
            }
            if needs.contains("adult") {
                DispatchNote(text: "Helping is for adults. Confirm you're 18 or older to turn it on.", icon: .userCheck)
                GhostButton(title: "I'm 18 or older") { await model.confirmAdult() }
                    .accessibilityIdentifier("waysICanHelp.adult")
            }
        }
    }

    private var quietPanel: some View {
        DispatchPanel(identifier: "waysICanHelp.quiet") {
            Toggle("Quiet hours", isOn: $model.quietOn)
                .scaledFont(15, weight: .medium)
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier("waysICanHelp.quietOn")
            if model.quietOn {
                DatePicker("From", selection: $model.quietStart, displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("waysICanHelp.quietStart")
                DatePicker("Until", selection: $model.quietEnd, displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("waysICanHelp.quietEnd")
            }
            DispatchNote(text: "Requests that come in quiet hours wait until they end.", icon: .moon)
        }
        .disabled(!model.canHelp)
    }

    private var invitesPanel: some View {
        DispatchPanel(identifier: "waysICanHelp.invites") {
            DispatchHeading(text: "Asked of you")
            ForEach(model.invites) { invite in
                Button {
                    if let id = invite.dispatchId { DeepLinkRouter.shared.handle(path: "/app/dispatch/\(id)") }
                } label: {
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(invite.categoryLabel ?? "A request")
                                .scaledFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text([invite.whereText, invite.help?.offerText].compactMap { $0 }.joined(separator: " \u{00B7} "))
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("waysICanHelp.invite.\(invite.id)")
            }
        }
    }
}

/// One section: Free Local Favors & Lending, or Paid Individual Help.
private struct WaysICanHelpPoolPanel: View {
    @Bindable var model: WaysICanHelpModel
    let paidPool: Bool
    var onOpenPayouts: @MainActor () -> Void = {}

    private var dto: HelperPoolDTO? {
        paidPool ? model.saved?.paid : model.saved?.favors
    }

    private var options: [HelperCategoryDTO] {
        paidPool ? model.saved?.paidOptions ?? [] : model.saved?.favorOptions ?? []
    }

    private var pool: Binding<WaysICanHelpModel.Pool> {
        paidPool ? $model.paid : $model.favors
    }

    var body: some View {
        DispatchPanel(identifier: paidPool ? "waysICanHelp.paid" : "waysICanHelp.favors") {
            Toggle(paidPool ? "Paid Individual Help" : "Free Local Favors & Lending ($0)", isOn: pool.enabled)
                .scaledFont(15, weight: .semibold)
                .tint(Theme.Color.primary600)
                .disabled(paidPool && dto?.canEnable == false && !pool.wrappedValue.enabled)
                .accessibilityIdentifier(paidPool ? "waysICanHelp.paidOn" : "waysICanHelp.favorsOn")
            Text(paidPool ? "Pet care, tutoring, moving help and the like, paid through Pantopus. Never licensed trades."
                : "Lend a tool, take in a package, water plants, check on a pet, jump a car.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if paidPool, let needs = dto?.needs, !needs.isEmpty { paidNeeds(needs) }
            if pool.wrappedValue.enabled {
                categories
                radius
                Stepper(value: pool.cap, in: paidPool ? 0...100 : 0...30) {
                    Text("Up to \(pool.wrappedValue.cap) a month").scaledFont(14.5)
                }
                .accessibilityIdentifier(paidPool ? "waysICanHelp.paidCap" : "waysICanHelp.favorsCap")
                if let count = dto?.monthCount {
                    DispatchNote(
                        text: dto?.capReached == true
                            ? "You reached this month's limit. You'll be asked again next month."
                            : "\(count) this month.",
                        icon: .calendar
                    )
                }
                if paidPool { rates }
            }
        }
        .disabled(!model.canHelp)
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DispatchHeading(text: "What you'd do")
            WrappingChips(options: options, picked: pool.wrappedValue.categories) { model.toggle($0, paidPool: paidPool) }
        }
    }

    private var radius: some View {
        let range: ClosedRange<Double> = paidPool ? 0.5...25 : 0.2...15
        return VStack(alignment: .leading, spacing: 4) {
            Text("Within \(String(format: "%.1f", pool.wrappedValue.radius)) mi of your home").scaledFont(14.5)
            Slider(value: pool.radius, in: range, step: 0.1)
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier(paidPool ? "waysICanHelp.paidRadius" : "waysICanHelp.favorsRadius")
        }
    }

    private func paidNeeds(_ needs: [String]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if needs.contains("phone") {
                DispatchNote(text: "Prove your phone number to take paid help.", icon: .phone, tint: Theme.Color.warning)
            }
            if needs.contains("payouts") {
                DispatchNote(text: "Set up payouts so you can be paid.", icon: .wallet, tint: Theme.Color.warning)
                GhostButton(title: "Set up payouts") { onOpenPayouts() }
                    .accessibilityIdentifier("waysICanHelp.payouts")
            }
        }
    }

    /// The least they'd take, per kind of help: private, used only to decide whom to ask.
    private var rates: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DispatchHeading(text: "The least you'd take (private)")
            ForEach(options.filter { pool.wrappedValue.categories.contains($0.key) }) { option in
                WaysICanHelpRateRow(option: option, rate: model.paid.rates[option.key]) { kind, dollars in
                    model.setRate(option.key, kind: kind, dollars: dollars)
                }
            }
        }
    }
}

/// One kind of paid help's lowest rate: an amount, per hour or for the job.
private struct WaysICanHelpRateRow: View {
    let option: HelperCategoryDTO
    let rate: HelperRateDTO?
    let onChange: @MainActor (_ kind: String, _ dollars: String) -> Void
    @State private var dollars = ""
    @State private var kind = "hourly"

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Text(option.label).scaledFont(14).frame(maxWidth: .infinity, alignment: .leading)
            TextField("$", text: $dollars)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .frame(width: 70)
                .textFieldStyle(.roundedBorder)
            Picker("", selection: $kind) {
                Text("/ hour").tag("hourly")
                Text("a job").tag("flat")
            }
            .pickerStyle(.menu)
            .labelsHidden()
        }
        .accessibilityIdentifier("waysICanHelp.rate.\(option.key)")
        .onAppear {
            if let rate {
                kind = rate.kind
                dollars = QuoteDraft.typed(rate.cents)
            }
        }
        .onChange(of: dollars) { _, value in onChange(kind, value) }
        .onChange(of: kind) { _, value in onChange(value, dollars) }
    }
}

/// Chips that wrap onto as many lines as they need.
private struct WrappingChips: View {
    let options: [HelperCategoryDTO]
    let picked: Set<String>
    let onTap: @MainActor (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A chip's narrowest; at the accessibility text sizes a big screen gives its words more.
    private var narrowest: CGFloat {
        WideLayout.isBigScreen && typeSize.isAccessibilitySize ? 280 : 130
    }

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: narrowest), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            ForEach(options) { option in
                let on = picked.contains(option.key)
                Button { onTap(option.key) } label: {
                    Text(option.label)
                        .scaledFont(13.5, weight: .medium)
                        .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                        .padding(.horizontal, Spacing.s3)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("waysICanHelp.category.\(option.key)")
            }
        }
    }
}
