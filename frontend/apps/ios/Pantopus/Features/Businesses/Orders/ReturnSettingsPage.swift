//
//  ReturnSettingsPage.swift
//  Pantopus
//
//  "Returns" in the ordering settings, beside "Delivery" and "Shipping" and made of the same parts, with the list of items that
//  can and can't be returned.
//

import SwiftUI

/// The way in, a row of the ordering settings.
@MainActor
struct ReturnSettingsRow: View {
    let model: ReturnSettingsModel
    let onOpen: @MainActor () -> Void

    var body: some View {
        if let line = model.wayIn {
            Section {
                Button { onOpen() } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Returns")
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
                .accessibilityIdentifier("storefrontSettings.returns")
            }
        }
    }
}

extension View {
    /// The returns page, pushed from the ordering settings; nothing picked on it is held once it is left.
    func returnSettingsPage(isShown: Binding<Bool>, model: ReturnSettingsModel) -> some View {
        navigationDestination(item: isShown.asPage) { _ in
            ReturnSettingsPage(model: model).pushedPage("returns")
        }
        .onChange(of: isShown.wrappedValue) { _, shown in
            if !shown { model.leave() }
        }
        .task { await model.look() }
    }
}

@MainActor
struct ReturnSettingsPage: View {
    let model: ReturnSettingsModel
    @State private var asksToDiscard = false
    @State private var choosesItems = false
    @State private var width: CGFloat = 0
    @State private var isWide = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        content
            .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .background(Theme.Color.appBg)
            .navigationTitle("Returns")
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
                        .accessibilityIdentifier("returnSettings.back")
                    }
                }
            }
            .swipeBackDisabled(holdsWork)
            .discardQuestion(isPresented: $asksToDiscard) { dismiss() }
            .sheet(isPresented: $choosesItems) {
                ReturnItemsSheet(businessId: model.businessId, items: model.saved?.items ?? []) { model.itemsSaved($0) }
                    .sheetLeavesScreenColumn()
            }
            .overlay(alignment: .top) { toast }
            .onChange(of: model.toast) { _, toast in
                if let toast { AccessibilityNotification.Announcement(toast.text).post() }
            }
            .sendsOnCommandReturn("Save", enabled: model.state == .loaded && model.canEditMoney, isSending: model.isSaving) {
                Task { await model.save() }
            }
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
                .accessibilityIdentifier("returnSettings.toast")
        }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    Shimmer(height: 220, cornerRadius: Radii.xl)
                    Shimmer(height: 260, cornerRadius: Radii.xl)
                }
                .padding(Spacing.s4)
            }
            .scrollDisabled(true)
            .accessibilityLabel("Loading your return settings")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn\u{2019}t load your return settings",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.open() }
            )
            .centeredClearOfFold()
        case .loaded:
            loaded
        }
    }

    private var takesThings: Bool {
        (model.draft.days ?? 0) > 0
    }

    private var loaded: some View {
        ScrollView {
            DeliverySettingsSides(isSplit: $isWide) {
                days
                    .placeColumn(.leading, order: 0)
                VStack(spacing: Spacing.s4) {
                    if takesThings {
                        postage
                        ways
                        address
                        items
                    }
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                VStack {
                    if let rule = model.customersRead {
                        ReturnRuleCard(heading: "Customers read", rule: rule, identifier: "returnSettings.customersRead")
                    }
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 2)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            if typeSize.isAccessibilitySize {
                footWords
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s4)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ShopSettingsFoot(
                words: footWords,
                saveProblem: model.said(.save),
                canSave: model.canEditMoney,
                isSaving: model.isSaving,
                isWide: isWide,
                width: width
            ) { await model.save() }
        }
        .accessibilityIdentifier("returnSettings")
    }

    private var footWords: ShopSettingsFootWords {
        ShopSettingsFootWords(
            counts: model.canEditMoney
                ? "Orders you already have keep their old rules."
                : model.canEdit ? "You can choose which items can go back. Ask the owner or an admin to change the rest."
                : "Your role can see these. Ask the owner or an admin to change them.",
            problem: model.problem?.text,
            page: "returnSettings"
        )
    }

    // MARK: - The cards

    private func card(_ title: String, field: ReturnSettingsField?, @ViewBuilder _ rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(verbatim: title)
                .scaledFont(17, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            rows()
            if let field, let words = model.said(field) {
                Text(verbatim: words)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .deliverySettingsCard()
        .disabled(!model.canEditMoney || model.isSaving)
    }

    private func choice(
        _ title: String, line: String? = nil, isOn: Bool, isCheckbox: Bool = false, id: String, tap: @escaping @MainActor () -> Void
    ) -> some View {
        StorefrontChoiceRow(title: title, isOn: isOn, isCheckbox: isCheckbox, line: line, action: tap)
            .accessibilityAddTraits(isOn ? .isSelected : [])
            .accessibilityIdentifier("returnSettings.\(id)")
    }

    private var days: some View {
        card("Can people change their mind?", field: .days) {
            choice("No returns", line: "Broken or wrong orders still count", isOn: model.draft.days == 0, id: "days.0") {
                model.change(.days) { $0.days = 0 }
            }
            ForEach([14, 30], id: \.self) { count in
                choice("Within \(count) days", isOn: model.draft.days == count, id: "days.\(count)") {
                    model.change(.days) { $0.days = count }
                }
            }
        }
    }

    private var postage: some View {
        card("Who pays the postage?", field: .postage) {
            choice("The customer", isOn: model.draft.postage == "customer", id: "postage.customer") {
                model.change(.postage) { $0.postage = "customer" }
            }
            choice("We do", line: "You send a label by message", isOn: model.draft.postage == "shop", id: "postage.shop") {
                model.change(.postage) { $0.postage = "shop" }
            }
        }
    }

    private var ways: some View {
        card("How it comes back", field: nil) {
            choice("By mail", isOn: model.draft.byMail, isCheckbox: true, id: "byMail") {
                model.change(.byMail) { $0.byMail.toggle() }
            }
            choice("Brought to the shop", isOn: model.draft.inPerson, isCheckbox: true, id: "inPerson") {
                model.change(.inPerson) { $0.inPerson.toggle() }
            }
            ForEach([ReturnSettingsField.byMail, .inPerson].compactMap { model.said($0) }, id: \.self) { words in
                Text(verbatim: words)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.error)
            }
        }
    }

    private var address: some View {
        card("Return address", field: .location) {
            let places = model.saved?.places ?? []
            ForEach(places) { place in
                choice(
                    place.name ?? place.address,
                    line: place.name == nil ? nil : place.address,
                    isOn: model.draft.locationId == place.id,
                    id: "place.\(place.id)"
                ) { model.change(.location) { $0.locationId = place.id } }
            }
            if !places.isEmpty {
                Text("A customer sees it once you say yes.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                Text("Add a place with an address first.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private var items: some View {
        let cant = (model.saved?.items ?? []).filter { !$0.returnable }.map(\.name)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { choosesItems = true } label: {
                HStack(spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Can\u{2019}t be returned")
                            .scaledFont(17, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(verbatim: cant.isEmpty ? "Everything can be returned" : cant.prefix(5)
                            .joined(separator: ", ") + (cant.count > 5 ? " and \(cant.count - 5) more" : ""))
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityIdentifier("returnSettings.cant")
                        Text("Food can\u{2019}t be returned unless you allow it.")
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
            .accessibilityIdentifier("returnSettings.choose")
        }
        .deliverySettingsCard()
        .disabled(!model.canEdit || model.isSaving)
    }
}

/// Each item with a switch: whether it can be returned.
@MainActor
private struct ReturnItemsSheet: View {
    let businessId: String
    let items: [ReturnSettingsDTO.Item]
    let onSaved: @MainActor (ReturnSettingsDTO) -> Void
    /// What was switched, by item.
    @State private var switched: [String: Bool] = [:]
    @State private var problem: String?
    @State private var isSaving = false
    @Environment(\.dismiss) private var dismiss

    private var changed: [ReturnSettingsDTO.Item] {
        items.filter { item in switched[item.id].map { $0 != item.returnable } ?? false }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("Switch on what people may send back. Food can\u{2019}t be returned unless you allow it.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(items) { item in
                        VStack(alignment: .leading, spacing: 2) {
                            Toggle(isOn: Binding(
                                get: { switched[item.id] ?? item.returnable },
                                set: { (switched[item.id], problem) = ($0, nil) }
                            )) {
                                Text(verbatim: item.name)
                                    .scaledFont(15)
                                    .foregroundStyle(Theme.Color.appText)
                            }
                            .tint(Theme.Color.business)
                            .disabled(!item.canChange || isSaving)
                            if !item.canChange {
                                Text("Sold in batches, so it can\u{2019}t be returned")
                                    .scaledFont(13)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("returnSettings.item.\(item.id)")
                    }
                    if let problem { StorefrontNotice(icon: .alertCircle, text: problem, tone: .error) }
                }
                .padding(Spacing.s4)
                .readableColumnBesideFold()
            }
            .background(Theme.Color.appBg)
            .navigationTitle("What can go back")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSaving) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PantopusButton(title: "Save", kind: .business, isLoading: isSaving, isEnabled: !changed.isEmpty) { await save() }
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                    .accessibilityIdentifier("returnSettings.items.save")
            }
        }
        .keepsTypedWords(!changed.isEmpty, isBusy: isSaving)
        .accessibilityIdentifier("returnSettings.items")
        .closesOnEscape("Cancel", enabled: changed.isEmpty && !isSaving) { dismiss() }
        .presentationSizingPageOnIPad()
    }

    private func save() async {
        guard !isSaving, !changed.isEmpty else { return }
        let change = ReturnableChange(
            add: changed.filter { switched[$0.id] == true }.map(\.id),
            remove: changed.filter { switched[$0.id] == false }.map(\.id)
        )
        isSaving = true
        defer { isSaving = false }
        do {
            // Saying the same twice changes nothing more, so a lost answer is just pressed again.
            let answer: ReturnableResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.chooseReturnable(businessId: businessId, change: change)
            )
            onSaved(answer.returns)
            dismiss()
        } catch {
            let fallback = "Couldn\u{2019}t save that. Try again."
            let words = (error as? StorefrontFailure).map { BusinessOrdersViewModel.words(for: $0, or: fallback) } ?? fallback
            problem = words
            AccessibilityNotification.Announcement(words).post()
        }
    }
}
