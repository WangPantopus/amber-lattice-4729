//
//  ShippingSettingsPage.swift
//  Pantopus
//
//  "Shipping" in the ordering settings, beside "Delivery" and made of the same parts (and as `ShippingSettings.tsx` on the
//  web): the shop's own answers, an example order worked out with them, and what counts toward free.
//

import SwiftUI

/// The way in, a row of the ordering settings. Nothing until a shop can have shipping.
@MainActor
struct ShippingSettingsRow: View {
    let model: ShippingSettingsModel
    let onOpen: @MainActor () -> Void

    var body: some View {
        if let line = model.wayIn {
            Section {
                Button { onOpen() } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Shipping")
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
                .accessibilityIdentifier("storefrontSettings.shipping")
            }
        }
    }
}

/// The ways in to the shop's own delivery, to its shipping and to its returns, one beside the other.
@MainActor
struct OwnWaysRows: View {
    let delivery: DeliverySettingsModel
    let shipping: ShippingSettingsModel
    let returns: ReturnSettingsModel
    @Binding var showsDelivery: Bool
    @Binding var showsShipping: Bool
    @Binding var showsReturns: Bool

    var body: some View {
        DeliverySettingsRow(model: delivery) {
            delivery.willOpen()
            showsDelivery = true
        }
        ShippingSettingsRow(model: shipping) {
            shipping.willOpen()
            showsShipping = true
        }
        ReturnSettingsRow(model: returns) {
            returns.willOpen()
            showsReturns = true
        }
    }
}

@MainActor
struct ShippingSettingsPage: View {
    @Bindable var model: ShippingSettingsModel
    @State private var example: DeliveryExampleModel
    @State private var asksToDiscard = false
    @State private var choosesItems = false
    /// The page's width, for the margins of the bar at its foot.
    @State private var width: CGFloat = 0
    /// The answers and the example stand beside each other: so do what Save counts for, and Save.
    @State private var isWide = false
    @FocusState private var focus: ShippingSettingsField?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(model: ShippingSettingsModel) {
        self.model = model
        _example = State(initialValue: DeliveryExampleModel(businessId: model.businessId))
    }

    var body: some View {
        content
            .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .background(Theme.Color.appBg)
            .navigationTitle("Shipping")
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
                        .accessibilityIdentifier("shippingSettings.back")
                    }
                }
            }
            .swipeBackDisabled(holdsWork)
            .discardQuestion(isPresented: $asksToDiscard) { dismiss() }
            .sheet(isPresented: $choosesItems) {
                BroughtItemsSheet(businessId: model.businessId, way: .shipping, mayPrice: model.canEditMoney) { items in
                    Task { await model.shippedSaved(items) }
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
                .accessibilityIdentifier("shippingSettings.toast")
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
            .accessibilityLabel("Loading your shipping settings")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn\u{2019}t load your shipping settings",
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
                ShippingSettingsForm(model: model, focus: $focus) { choosesItems = true }
                    .placeColumn(.leading, order: 0)
                DeliveryExampleCard(
                    model: example,
                    ask: model.exampleAsk,
                    isTaxed: (model.settings?.taxRateBps ?? 0) > 0,
                    isMine: model.canEditMoney,
                    way: .shipping
                )
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                DeliveryCountsCard(page: "shippingSettings")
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
        .accessibilityIdentifier("shippingSettings")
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
        let counts = model.canEdit
            ? "Changes count for new orders only."
            : "Your role can see these. Ask the owner or an admin to change them."
        let marked = model.problems.isEmpty ? nil : "Look at what is marked above."
        let problem = model.problems.first { $0.field == .save }?.text ?? marked
        return ShopSettingsFootWords(counts: counts, problem: problem, page: "shippingSettings")
    }

    private func save() {
        Task { await model.save() }
    }

    /// Goes to what can't be saved and reads it out, so a refused Save doesn't look like nothing happened.
    private func showProblem(with proxy: ScrollViewProxy) {
        guard let first = model.problems.first else { return }
        withAnimation(reduceMotion ? nil : .default) { proxy.scrollTo(first.field, anchor: .center) }
        let types = first.field == .fee || (first.field == .line && model.draft.amounts.line == .other)
        focus = types ? first.field : nil
        AccessibilityNotification.Announcement(first.text).post()
    }
}

extension View {
    /// The shipping page, pushed from the ordering settings; nothing typed on it is held once it is left.
    func shippingSettingsPage(isShown: Binding<Bool>, model: ShippingSettingsModel) -> some View {
        navigationDestination(item: isShown.asPage) { _ in
            ShippingSettingsPage(model: model).pushedPage("shipping")
        }
        .onChange(of: isShown.wrappedValue) { _, shown in
            if !shown { model.leave() }
        }
        .task { await model.look() }
    }
}
