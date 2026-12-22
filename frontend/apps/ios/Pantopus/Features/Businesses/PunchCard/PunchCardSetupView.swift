//
//  PunchCardSetupView.swift
//  Pantopus
//
//  "Punch card" (Phase C1), from the business's dashboard and its menu: the card as customers see it, on or off, how it
//  fills, what it gives, and how many people have one.
//

import SwiftUI

@MainActor
struct PunchCardSetupView: View {
    @State private var model: PunchCardSetupModel
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The screen's width, for the side-by-side layout on a wide window.
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the screen (held sideways): the card ends at it, its settings start past it.
    @State private var hinge: PlaceHinge?
    @State private var asksToDiscard = false
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.besideList) private var besideList
    private let onBack: @MainActor () -> Void

    init(businessId: String, onBack: @escaping @MainActor () -> Void) {
        _model = State(initialValue: PunchCardSetupModel(businessId: businessId))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Punch card", onBack: { if holdsChanges { asksToDiscard = true } else { onBack() } }, action: nil)
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                ToastView(message: toast)
                    .padding(.bottom, 90)
                    .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
                    .accessibilityIdentifier("punchCardSetup.toast")
            }
        }
        .task { await model.load() }
        .toolbar(.hidden, for: .navigationBar)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // Where the card stands beside its settings (an iPad window, the open Duo held sideways) the screen takes the
        // window's whole width.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        .swipeBackDisabled(holdsChanges)
        // Beside the rows of Loyalty & Offers: its row says how the card stands.
        .hasUnsavedChanges(holdsChanges)
        .onChange(of: model.saves) { _, _ in besideList?.itemChanged() }
        .discardQuestion(isPresented: $asksToDiscard, discard: onBack)
        .accessibilityIdentifier("punchCardSetup")
    }

    /// On a big screen the menu is one tap away: it, and Back, ask before changes are dropped. A phone is as before.
    private var holdsChanges: Bool {
        WideLayout.isBigScreen && model.isDirty
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            sides {
                Shimmer(height: 150, cornerRadius: Radii.xl)
                    .frame(maxWidth: 440)
                    .padding(Spacing.s5)
            } settings: {
                VStack(spacing: Spacing.s4) {
                    if !isWide { Shimmer(height: 150, cornerRadius: Radii.xl) }
                    Shimmer(height: 260, cornerRadius: Radii.lg)
                    Spacer()
                }
                .padding(Spacing.s4)
            }
            .accessibilityIdentifier("punchCardSetup.loading")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your punch card",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .centeredClearOfFold()
        case .loaded:
            sides { previewPane } settings: { form(showsPreview: !isWide) }
        }
    }

    /// The window holds the card beside its settings (the shared rule); beside a list, where they are the second and the
    /// third column, they want more room.
    private var isWide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
            && (!isOpenedBesideList || width >= ListBesideDetailWidth.minimumDetailWithPanel)
    }

    /// The card's side: up to the Duo's fold, else two fifths of the window, and what the settings don't need in a very
    /// wide one.
    private var cardWidth: CGFloat {
        foldGap > 0
            ? ListBesideDetailWidth.list(in: width, hinge: hinge)
            : max(380, (width * 0.42).rounded(), width - 701)
    }

    /// Between the two sides: the Duo's fold; none elsewhere.
    private var foldGap: CGFloat {
        ListBesideDetailWidth.foldGap(in: width, hinge: hinge)
    }

    /// A wide window: the card as customers see it stays in view on the left while its settings change on the right, each
    /// on its own side of the Duo's fold. The settings keep their place either way, so turning, folding or resizing the
    /// window keeps where they were scrolled to and the field being typed in; only the card's pane comes and goes.
    private func sides(@ViewBuilder card: () -> some View, @ViewBuilder settings: () -> some View) -> some View {
        HStack(alignment: .top, spacing: Spacing.s0) {
            if isWide {
                card().frame(width: cardWidth)
                if foldGap > 0 { Color.clear.frame(width: foldGap) }
                Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea(edges: .bottom)
            }
            settings()
        }
    }

    /// The live card beside the settings on a wide window.
    private var previewPane: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("How customers see it")
                    .font(.footnote)
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                PunchCardView(card: model.preview)
                previewNotes
                    .font(.footnote)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: 440, alignment: .leading)
            .padding(Spacing.s5)
            .frame(maxWidth: .infinity)
        }
    }

    private var previewNotes: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let stats = model.stats, stats.enrolled > 0 { Text(words(stats)) }
            if !model.canEdit { Text("Only people who can edit the catalog can change it.") }
        }
    }

    private func form(showsPreview: Bool) -> some View {
        Form {
            if showsPreview {
                Section {
                    PunchCardView(card: model.preview)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                } header: {
                    Text("How customers see it")
                } footer: {
                    previewNotes
                }
            }
            Group {
                Section {
                    Toggle("Punch card is on", isOn: $model.isOn)
                        .accessibilityIdentifier("punchCardSetup.on")
                    TextField("Name", text: $model.title)
                        .onChange(of: model.title) { _, new in if new.count > 80 { model.title = String(new.prefix(80)) } }
                        .accessibilityLabel("Name of the card")
                        .accessibilityIdentifier("punchCardSetup.title")
                } footer: {
                    Text("While it's off, nobody earns on it, and what they earned waits.")
                }
                filling
                reward
            }
            .disabled(!model.canEdit)
        }
        .tint(Theme.Color.business)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { if model.canEdit { saveBar } }
    }

    private var filling: some View {
        Section {
            Picker("It fills by", selection: $model.kind) {
                Text("Orders").tag(LoyaltyKind.stamps)
                Text("Dollars spent").tag(LoyaltyKind.spend)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("punchCardSetup.kind")
            switch model.kind {
            case .stamps:
                Stepper("\(model.orders) orders", value: $model.orders, in: 2...30)
                    .accessibilityIdentifier("punchCardSetup.orders")
            case .spend:
                dollars("Spent to fill it", text: $model.spendText, identifier: "punchCardSetup.spend")
            }
            dollars("Smallest order that counts", text: $model.minOrderText, identifier: "punchCardSetup.least")
        } header: {
            Text("How it fills")
        } footer: {
            Text("Card orders you accept count, and payments at your counter's code. Cash at the counter doesn't.")
        }
    }

    private var reward: some View {
        Section {
            Picker("The reward is", selection: $model.rewardKind) {
                Text("Dollars off").tag(LoyaltyRewardKind.fixedCents)
                Text("Percent off").tag(LoyaltyRewardKind.percentOff)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("punchCardSetup.rewardKind")
            switch model.rewardKind {
            case .fixedCents:
                dollars("Off their order", text: $model.rewardText, identifier: "punchCardSetup.reward")
            case .percentOff:
                Stepper("\(model.percent)% off their order", value: $model.percent, in: 5...100, step: 5)
                    .accessibilityIdentifier("punchCardSetup.percent")
                dollars("At most (optional)", text: $model.capText, identifier: "punchCardSetup.cap")
            }
            Toggle("Rewards run out", isOn: $model.expires)
                .accessibilityIdentifier("punchCardSetup.expires")
            if model.expires {
                Stepper("After \(model.expiresDays) days", value: $model.expiresDays, in: 7...365)
                    .accessibilityIdentifier("punchCardSetup.expiresDays")
            }
        } header: {
            Text("What they get")
        } footer: {
            Text("You pay for the reward: it comes off what they order. It can't be used with a coupon.")
        }
    }

    private func dollars(_ label: String, text: Binding<String>, identifier: String) -> some View {
        HStack {
            Text(label).allowsHitTesting(false)
            Spacer()
            Text("$").allowsHitTesting(false)
            TextField("0", text: text)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .fixedSize()
                .accessibilityLabel("\(label), in dollars")
                .accessibilityIdentifier(identifier)
        }
        .typesInFieldOnTap(reach: Spacing.s2)
    }

    /// What was wrong is said over the button, where the eye is: the end of the form is behind it.
    private var saveBar: some View {
        VStack(spacing: Spacing.s3) {
            if let error = model.error {
                StorefrontNotice(icon: .alertCircle, text: error, tone: .error)
                    .accessibilityIdentifier("punchCardSetup.error")
            }
            PantopusButton(title: model.exists ? "Save" : "Start the punch card", kind: .business, isLoading: model.isSaving) {
                Keyboard.close()
                await model.save()
            }
            .accessibilityIdentifier("punchCardSetup.save")
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .besideFold()
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    /// "12 customers have one. 5 rewards earned, 3 used."
    private func words(_ stats: LoyaltyStatsDTO) -> String {
        let people = stats.enrolled == 1 ? "1 customer has one" : "\(stats.enrolled) customers have one"
        return "\(people). \(stats.issued) \(stats.issued == 1 ? "reward" : "rewards") earned, \(stats.redeemed) used."
    }
}
