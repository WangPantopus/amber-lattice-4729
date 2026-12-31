//
//  BroughtItemsSheet.swift
//  Pantopus
//
//  "Items you bring" (as `BroughtItems.tsx` on the web): which of the items people can order the shop brings itself. The rest
//  can only be picked up.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class BroughtItemsModel {
    struct Item: Identifiable, Equatable {
        let id: String
        let name: String
        let price: String
        let isBrought: Bool
    }

    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var state: State = .loading
    private(set) var items: [Item] = []
    private(set) var isSaving = false
    private(set) var error: String?
    /// Only what was tapped here: an item somebody else changed meanwhile isn't put back.
    private var tapped: [String: Bool] = [:]
    /// Items one change may name (the server's limit).
    private static let mostAtOnce = 500
    private let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func isTicked(_ item: Item) -> Bool {
        tapped[item.id] ?? item.isBrought
    }

    var isEveryTicked: Bool {
        !items.isEmpty && items.allSatisfy(isTicked)
    }

    var changed: [Item] {
        items.filter { isTicked($0) != $0.isBrought }
    }

    func load() async {
        do {
            let active = BusinessCatalogStatus.active.rawValue
            items = try await BusinessCatalogPages.items(businessId: businessId, status: active, client: api)
                .filter { $0.status == active && $0.isOrderable == true }
                .map(Self.item)
            state = .loaded
        } catch {
            guard state != .loaded, !(error is CancellationError) else { return }
            state = .failed(message: (error as? APIError)?.errorDescription ?? "Your items didn\u{2019}t load.")
        }
    }

    private static func item(_ item: BusinessCatalogManagedItemDTO) -> Item {
        Item(
            id: item.id,
            name: item.name,
            price: item.priceCents.map(BusinessMoneyFormat.money) ?? "",
            isBrought: item.fulfillmentModes?.contains("local_delivery") == true
        )
    }

    func toggle(_ item: Item) {
        tapped[item.id] = !isTicked(item)
    }

    func toggleEvery() {
        let on = !isEveryTicked
        for item in items {
            tapped[item.id] = on
        }
    }

    /// Whether it was saved, and how many the shop brings now.
    func save() async -> (isSaved: Bool, items: DeliverySettingsDTO.Items?) {
        let chosen = changed
        guard !isSaving, !chosen.isEmpty else { return (false, nil) }
        isSaving = true
        defer { isSaving = false }
        error = nil
        do {
            var now: DeliverySettingsDTO.Items?
            for start in stride(from: 0, to: chosen.count, by: Self.mostAtOnce) {
                let part = chosen[start..<min(start + Self.mostAtOnce, chosen.count)]
                let change = BroughtItemsChange(
                    add: part.filter(isTicked).map(\.id),
                    remove: part.filter { !isTicked($0) }.map(\.id)
                )
                let answer: BroughtItemsResponse = try await StorefrontAPI.send(
                    StorefrontEndpoints.chooseBrought(businessId: businessId, change: change), api: api
                )
                now = answer.items
            }
            return (true, now)
        } catch {
            let fallback = "Couldn\u{2019}t save that. Try again."
            self.error = (error as? StorefrontFailure)?.message(or: fallback) ?? fallback
            // Part of a long list may have been saved.
            await load()
            return (false, nil)
        }
    }
}

@MainActor
struct BroughtItemsSheet: View {
    @State private var model: BroughtItemsModel
    private let onSaved: @MainActor (DeliverySettingsDTO.Items?) -> Void
    @Environment(\.dismiss) private var dismiss

    init(businessId: String, onSaved: @escaping @MainActor (DeliverySettingsDTO.Items?) -> Void) {
        _model = State(initialValue: BroughtItemsModel(businessId: businessId))
        self.onSaved = onSaved
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Items you bring")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                            .disabled(model.isSaving)
                            .accessibilityIdentifier("broughtItems.cancel")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { if !model.items.isEmpty { bottom } }
        }
        .task { await model.load() }
        // On a big screen a tap beside it would drop what is ticked: Cancel does that.
        .keepsTypedWords(!model.changed.isEmpty, isBusy: model.isSaving)
        .onChange(of: model.error) { _, words in
            if let words { AccessibilityNotification.Announcement(words).post() }
        }
        .accessibilityIdentifier("broughtItems")
        .closesOnEscape("Cancel", enabled: model.changed.isEmpty && !model.isSaving) { dismiss() }
        .presentationSizingPageOnIPad()
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                ForEach(0..<5, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.lg) }
                Spacer()
            }
            .padding(Spacing.s4)
            .accessibilityLabel("Loading your items")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn\u{2019}t load your items",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .centeredClearOfFold()
        case .loaded where model.items.isEmpty:
            EmptyState(
                icon: .shoppingBag,
                headline: "Nothing can be ordered yet",
                subcopy: "Nothing on your page can be ordered yet. Choose what people can order in Orders first."
            )
            .centeredClearOfFold()
        case .loaded:
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("""
                    Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with \
                    something you don\u{2019}t bring can\u{2019}t be delivered.
                    """)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    if model.items.count > 1 { every }
                    list
                }
                .readableWidth()
                .padding(Spacing.s4)
                // The page's color reaches a wide sheet's sides.
                .frame(maxWidth: .infinity)
            }
        }
    }

    private var every: some View {
        Button { model.toggleEvery() } label: {
            Text(model.isEveryTicked ? "Untick all" : "Tick all \(model.items.count)")
                .frame(minHeight: 44)
                .pointerClickArea()
                .pointerHighlightsWords()
        }
        .scaledFont(14, weight: .semibold)
        .foregroundStyle(Theme.Color.business)
        .disabled(model.isSaving)
        .accessibilityIdentifier("broughtItems.all")
    }

    private var list: some View {
        LazyVStack(spacing: Spacing.s0) {
            ForEach(model.items) { item in
                row(item)
                if item.id != model.items.last?.id {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, 14)
                }
            }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private func row(_ item: BroughtItemsModel.Item) -> some View {
        let isTicked = model.isTicked(item)
        return Button { model.toggle(item) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(isTicked ? .checkCircle : .circle, size: 22, color: isTicked ? Theme.Color.business : Theme.Color.appTextMuted)
                Text(item.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Text(item.price)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .wholePrice()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 52)
            .pointerRowHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.isSaving)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isTicked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("broughtItems.\(item.id)")
    }

    private var bottom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = model.error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
            PantopusButton(
                title: "Save", kind: .business, isLoading: model.isSaving, isEnabled: !model.changed.isEmpty
            ) {
                let saved = await model.save()
                guard saved.isSaved else { return }
                onSaved(saved.items)
                dismiss()
            }
            .accessibilityIdentifier("broughtItems.save")
        }
        .padBottomActionWidth()
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
    }
}
