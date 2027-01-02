//
//  DeliverySettingsPage.swift
//  Pantopus
//
//  "Delivery" in the ordering settings, as drawn in docs/product/buying-journey (setup-iphone, -ipad and -duo) and as
//  `DeliverySettings.tsx` on the web: the shop's own answers, an example order worked out with them, and what counts toward
//  free. Beside each other on a wide sheet; one under the other elsewhere.
//

import SwiftUI

/// The way in, a row of the ordering settings. Nothing until a shop can have delivery.
@MainActor
struct DeliverySettingsRow: View {
    let model: DeliverySettingsModel
    let onOpen: @MainActor () -> Void

    var body: some View {
        if let line = model.wayIn {
            Section {
                Button { onOpen() } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Your own delivery")
                                .foregroundStyle(Theme.Color.appText)
                            Text(line)
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("storefrontSettings.delivery")
            }
        }
    }
}

@MainActor
struct DeliverySettingsPage: View {
    @Bindable var model: DeliverySettingsModel
    @State private var example: DeliveryExampleModel
    @State private var asksToDiscard = false
    @State private var choosesItems = false
    /// The page's width, for the margins of the bar at its foot.
    @State private var width: CGFloat = 0
    /// The answers and the example stand beside each other: so do what Save counts for, and Save.
    @State private var isWide = false
    @FocusState private var focus: DeliverySettingsField?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(model: DeliverySettingsModel) {
        self.model = model
        _example = State(initialValue: DeliveryExampleModel(businessId: model.businessId))
    }

    var body: some View {
        content
            .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .background(Theme.Color.appBg)
            .navigationTitle("Delivery")
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(holdsWork)
            .toolbar {
                if holdsWork {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { asksToDiscard = true } label: {
                            Icon(.chevronLeft, size: 20, color: Theme.Color.appText)
                        }
                        .disabled(model.isSaving)
                        .accessibilityLabel("Back")
                        .accessibilityIdentifier("deliverySettings.back")
                    }
                }
            }
            .swipeBackDisabled(holdsWork)
            .discardQuestion(isPresented: $asksToDiscard) { dismiss() }
            .sheet(isPresented: $choosesItems) {
                BroughtItemsSheet(businessId: model.businessId) { items in
                    Task { await model.broughtSaved(items) }
                }
            }
            .overlay(alignment: .top) { toast }
            .onChange(of: model.toast) { _, toast in
                if let toast { AccessibilityNotification.Announcement(toast.text).post() }
            }
            .sendsOnCommandReturn("Save", enabled: model.state == .loaded && model.canEdit, isSending: model.isSaving) { save() }
            .task { await model.open() }
    }

    private var holdsWork: Bool {
        model.hasChanges || model.isSaving
    }

    @ViewBuilder private var toast: some View {
        if let toast = model.toast {
            ToastView(message: toast)
                .padding(.top, Spacing.s3)
                .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
                .accessibilityIdentifier("deliverySettings.toast")
        }
    }

    // MARK: - States

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ScrollView {
                DeliverySettingsSides(isSplit: $isWide) {
                    Shimmer(height: 420, cornerRadius: Radii.xl)
                        .placeColumn(.leading, order: 0)
                    Shimmer(height: 320, cornerRadius: Radii.xl)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            .scrollDisabled(true)
            .accessibilityLabel("Loading your delivery settings")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn\u{2019}t load your delivery settings",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.open() }
            )
            .centeredClearOfFold()
        case .loaded:
            ScrollViewReader { proxy in
                loaded.onChange(of: model.refusals) { _, _ in showProblem(with: proxy) }
            }
        }
    }

    private var loaded: some View {
        ScrollView {
            DeliverySettingsSides(isSplit: $isWide) {
                DeliverySettingsForm(model: model, focus: $focus) { choosesItems = true }
                    .placeColumn(.leading, order: 0)
                DeliveryExampleCard(
                    model: example,
                    ask: model.exampleAsk,
                    isTaxed: (model.settings?.taxRateBps ?? 0) > 0,
                    isMine: model.canEditMoney
                )
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                DeliveryCountsCard()
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            if typeSize.isAccessibilitySize {
                footWords
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s4)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: focus) { old, _ in
            if let old { model.tidy(old) }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { bar }
        .accessibilityIdentifier("deliverySettings")
    }

    // MARK: - The foot of the page

    private var bar: some View {
        ShopSettingsFoot(
            words: footWords,
            saveProblem: model.problems.first { $0.field == .save }?.text,
            canSave: model.canEdit,
            isSaving: model.isSaving,
            isWide: isWide,
            width: width
        ) { await model.save() }
    }

    private var footWords: ShopSettingsFootWords {
        ShopSettingsFootWords(counts: counts, problem: barProblem, page: "deliverySettings")
    }

    /// The seal counts at once, also for orders that haven\u{2019}t left.
    private var counts: String {
        guard model.canEdit else { return "Your role can see these. Ask the owner or an admin to change them." }
        return model.saved?.knowsSeal == true
            ? "Except for the seal, changes count for new orders only."
            : "Changes count for new orders only."
    }

    private var barProblem: String? {
        guard !model.problems.isEmpty else { return nil }
        return model.problems.first { $0.field == .save }?.text ?? "Look at what is marked above."
    }

    private func save() {
        Task { await model.save() }
    }

    /// Goes to what can't be saved and reads it out, so a refused Save doesn't look like nothing happened.
    private func showProblem(with proxy: ScrollViewProxy) {
        guard let first = model.problems.first else { return }
        Task { @MainActor in
            // The days open first.
            try? await Task.sleep(for: .milliseconds(100))
            withAnimation(reduceMotion ? nil : .default) { proxy.scrollTo(first.field, anchor: .center) }
            let types = [.fee, .miles, .least].contains(first.field) || (first.field == .line && model.draft.line == .other)
            focus = types ? first.field : nil
            AccessibilityNotification.Announcement(first.text).post()
        }
    }
}

/// What a change counts for, and what stands in the way of saving it.
@MainActor
struct ShopSettingsFootWords: View {
    let counts: String
    let problem: String?
    /// "deliverySettings", or "shippingSettings".
    let page: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let problem { refusal(problem) }
            Text(counts)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .scaledFont(13)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    func refusal(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("\(page).problem")
    }
}

/// What it counts for, and Save: under each other, or each under its own column. At the largest text sizes the words are the
/// page's own last lines, or they and Save would leave no room for it.
@MainActor
struct ShopSettingsFoot: View {
    let words: ShopSettingsFootWords
    let saveProblem: String?
    let canSave: Bool
    let isSaving: Bool
    let isWide: Bool
    let width: CGFloat
    let save: @MainActor () async -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = isWide
            ? AnyLayout(HStackLayout(spacing: WideLayout.gap))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
        return layout {
            if !typeSize.isAccessibilitySize {
                words
            } else if let saveProblem {
                words.refusal(saveProblem)
            }
            if canSave {
                PantopusButton(title: "Save", kind: .business, isLoading: isSaving) { await save() }
                    .accessibilityIdentifier("\(words.page).save")
            }
        }
        .frame(maxWidth: isWide ? .infinity : 560)
        .besideFold(!isWide)
        .padding(.vertical, Spacing.s3)
        .padding(.horizontal, isWide ? WideLayout.margin(in: width) : Spacing.s4)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}

/// The answers on one side, the example on the other. In a sheet a side is narrower than a page's column: the open Duo's sheet
/// holds a small phone's line on each side of its fold, an iPad mini's a little more. Upright the Duo has one column, as drawn.
struct DeliverySettingsSides<Content: View>: View {
    @Binding var isSplit: Bool
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = WideLayout.isBigScreen && !typeSize.isAccessibilitySize
        let narrowest: CGFloat = hinge == nil ? 320 : 288
        let split = allowed && PlaceColumnsSplit(width: width, hinge: hinge, gap: WideLayout.gap, minimumColumn: narrowest) != nil
        PlaceColumnsLayout(splits: allowed, hinge: hinge, gap: WideLayout.gap, minimumColumn: narrowest) { content() }
            .modifier(PlaceSectionsReadTogether())
            .environment(\.placeColumnsSplit, split)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
            .onChange(of: split, initial: true) { _, now in isSplit = now }
    }
}

/// "What counts toward free", on the delivery page and on the shipping one.
struct DeliveryCountsCard: View {
    var page = "deliverySettings"

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("What counts toward free")
                .scaledFont(17, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            line(
                .check,
                Theme.Color.success,
                Text("Your items at the price people see,").fontWeight(.semibold) + Text(" after your specials")
            )
            line(.minus, Theme.Color.appTextSecondary, Text("Coupons and rewards never take it away"))
            line(.minus, Theme.Color.appTextSecondary, Text("Tax, tips, delivery and shipping fees don\u{2019}t count"))
            line(.minus, Theme.Color.appTextSecondary, Text("A gift card is a way to pay, so it changes nothing"))
        }
        .deliverySettingsCard()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(page).counts")
    }

    private func line(_ icon: PantopusIcon, _ color: Color, _ words: Text) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(icon, size: 16, color: color)
                .padding(.top, 1)
                .accessibilityHidden(true)
            words
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

extension View {
    func deliverySettingsCard() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}
