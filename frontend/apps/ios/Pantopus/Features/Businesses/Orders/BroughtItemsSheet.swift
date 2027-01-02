//
//  BroughtItemsSheet.swift
//  Pantopus
//
//  "Items you bring" (as `BroughtItems.tsx` on the web) and "Items you ship": which of the items people can order the shop
//  brings itself, or sends by a carrier.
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
        /// What one of it costs more to ship; nil for nothing of its own.
        let bigItemCents: Int?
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
    /// What a big item costs more, as it is typed here.
    private var more: [String: String] = [:]
    /// Items one change may name (the server's limit).
    private static let mostAtOnce = 500
    private let businessId: String
    /// Which items are chosen: what the shop brings, or what it ships.
    let way: FulfillmentWay
    /// May say what a big item costs more to ship: for whoever manages the money.
    let mayPrice: Bool
    private let api: APIClient

    init(businessId: String, way: FulfillmentWay = .delivery, mayPrice: Bool = false, api: APIClient = .shared) {
        self.businessId = businessId
        self.way = way
        self.mayPrice = mayPrice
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

    var hasChanges: Bool {
        !changed.isEmpty || !repriced.isEmpty
    }

    /// Whether the amount of a big item stands under it.
    func asksMore(_ item: Item) -> Bool {
        way == .shipping && isTicked(item) && (mayPrice || item.bigItemCents != nil)
    }

    func moreTyped(_ item: Item) -> String {
        more[item.id] ?? item.bigItemCents.map(BusinessMoneyFormat.money) ?? ""
    }

    func typeMore(_ item: Item, _ words: String) {
        more[item.id] = words
        error = nil
    }

    /// "15" becomes "$15.00" once its box is left.
    func tidyMore(_ id: String) {
        guard let cents = more[id].flatMap(DeliverySettingsWords.cents), cents > 0 else { return }
        more[id] = BusinessMoneyFormat.money(cents)
    }

    /// `.off`: nothing more. Nil while what is typed is no such amount.
    private func charge(of item: Item) -> DeliveryLimit? {
        let typed = moreTyped(item).trimmingCharacters(in: .whitespaces)
        if typed.isEmpty { return .off }
        guard let cents = DeliverySettingsWords.cents(typed), cents <= 1_000_000 else { return nil }
        return cents == 0 ? .off : .cents(cents)
    }

    /// The big items whose amount changed here.
    private var repriced: [Item] {
        guard way == .shipping, mayPrice else { return [] }
        return items.filter { item in
            more[item.id] != nil && isTicked(item) && charge(of: item) != item.bigItemCents.map(DeliveryLimit.cents) ?? .off
        }
    }

    func load() async {
        do {
            let active = BusinessCatalogStatus.active.rawValue
            items = try await BusinessCatalogPages.items(businessId: businessId, status: active, client: api)
                .filter { $0.status == active && $0.isOrderable == true }
                .map { item($0) }
            state = .loaded
        } catch {
            guard state != .loaded, !(error is CancellationError) else { return }
            state = .failed(message: (error as? APIError)?.errorDescription ?? "Your items didn\u{2019}t load.")
        }
    }

    private func item(_ item: BusinessCatalogManagedItemDTO) -> Item {
        Item(
            id: item.id,
            name: item.name,
            price: item.priceCents.map(BusinessMoneyFormat.money) ?? "",
            isBrought: item.fulfillmentModes?.contains(way.rawValue) == true,
            bigItemCents: item.bigItemCents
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

    struct Saved {
        let isSaved: Bool
        /// Which items are ticked changed, and how many the shop brings or ships now.
        var didTick = false
        var items: DeliverySettingsDTO.Items?
    }

    func save() async -> Saved {
        let chosen = changed
        let priced = repriced
        guard !isSaving, hasChanges else { return Saved(isSaved: false) }
        if let wrong = priced.first(where: { charge(of: $0) == nil }) {
            error = "Enter $0.01 to $10,000.00 for \(wrong.name), or leave it empty."
            return Saved(isSaved: false)
        }
        isSaving = true
        defer { isSaving = false }
        error = nil
        do {
            let now = try await tick(chosen)
            for item in priced {
                var cents: Int?
                if case let .cents(typed)? = charge(of: item) { cents = typed }
                let _: BigItemResponse = try await StorefrontAPI.send(
                    StorefrontEndpoints.setBigItem(businessId: businessId, itemId: item.id, change: BigItemChange(bigItemCents: cents)),
                    api: api
                )
            }
            return Saved(isSaved: true, didTick: !chosen.isEmpty, items: now)
        } catch {
            let fallback = "Couldn\u{2019}t save that. Try again."
            self.error = (error as? StorefrontFailure)?.message(or: fallback) ?? fallback
            // Part of a long list may have been saved.
            await load()
            return Saved(isSaved: false)
        }
    }

    private func tick(_ chosen: [Item]) async throws -> DeliverySettingsDTO.Items? {
        var now: DeliverySettingsDTO.Items?
        for start in stride(from: 0, to: chosen.count, by: Self.mostAtOnce) {
            let part = chosen[start..<min(start + Self.mostAtOnce, chosen.count)]
            let change = BroughtItemsChange(add: part.filter(isTicked).map(\.id), remove: part.filter { !isTicked($0) }.map(\.id))
            let endpoint = way == .shipping
                ? StorefrontEndpoints.chooseShipped(businessId: businessId, change: change)
                : StorefrontEndpoints.chooseBrought(businessId: businessId, change: change)
            let answer: BroughtItemsResponse = try await StorefrontAPI.send(endpoint, api: api)
            now = answer.items
        }
        return now
    }
}

@MainActor
struct BroughtItemsSheet: View {
    @State private var model: BroughtItemsModel
    private let onSaved: @MainActor (DeliverySettingsDTO.Items?) -> Void
    /// The big item whose amount is being typed.
    @FocusState private var typing: String?
    @Environment(\.dismiss) private var dismiss

    init(
        businessId: String,
        way: FulfillmentWay = .delivery,
        mayPrice: Bool = false,
        onSaved: @escaping @MainActor (DeliverySettingsDTO.Items?) -> Void
    ) {
        _model = State(initialValue: BroughtItemsModel(businessId: businessId, way: way, mayPrice: mayPrice))
        self.onSaved = onSaved
    }

    private var isShipping: Bool {
        model.way == .shipping
    }

    private var sheet: String {
        isShipping ? "shippedItems" : "broughtItems"
    }

    private var explained: String {
        guard isShipping else {
            return """
            Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with something \
            you don\u{2019}t bring can\u{2019}t be delivered.
            """
        }
        let parcels = """
        Tick what you can send in a parcel. Fresh food and anything that breaks or spoils on the way stays out. An order with \
        something you don\u{2019}t ship can\u{2019}t be shipped.
        """
        return model.mayPrice ? "\(parcels) What a big item costs more is always charged, also when shipping is free." : parcels
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle(isShipping ? "Items you ship" : "Items you bring")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                            .disabled(model.isSaving)
                            .accessibilityIdentifier("\(sheet).cancel")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { if !model.items.isEmpty { bottom } }
        }
        .task { await model.load() }
        .onChange(of: typing) { old, _ in
            if let old { model.tidyMore(old) }
        }
        // On a big screen a tap beside it would drop what is ticked: Cancel does that.
        .keepsTypedWords(model.hasChanges, isBusy: model.isSaving)
        .onChange(of: model.error) { _, words in
            if let words { AccessibilityNotification.Announcement(words).post() }
        }
        .accessibilityIdentifier(sheet)
        .closesOnEscape("Cancel", enabled: !model.hasChanges && !model.isSaving) { dismiss() }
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
                    Text(explained)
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
            .scrollDismissesKeyboard(.interactively)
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
        .accessibilityIdentifier("\(sheet).all")
    }

    private var list: some View {
        LazyVStack(spacing: Spacing.s0) {
            ForEach(model.items) { item in
                row(item)
                if model.asksMore(item) { bigItem(item) }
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
        .accessibilityIdentifier("\(sheet).\(item.id)")
    }

    private func bigItem(_ item: BroughtItemsModel.Item) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Big item: costs more to ship")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
            TextField("Nothing more", text: Binding(get: { model.moreTyped(item) }, set: { model.typeMore(item, $0) }))
                .keyboardType(.decimalPad)
                .focused($typing, equals: item.id)
                .scaledFont(16)
                .foregroundStyle(model.mayPrice ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .deliverySettingsBox(isFocused: typing == item.id)
                .typesInFieldOnTap()
                .frame(maxWidth: 200)
                .disabled(!model.mayPrice || model.isSaving)
                .accessibilityLabel("What \(item.name) costs more to ship")
                .accessibilityIdentifier("\(sheet).\(item.id).bigItem")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 48)
        .padding(.trailing, 14)
        .padding(.bottom, Spacing.s3)
    }

    private var bottom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = model.error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
            PantopusButton(
                title: "Save", kind: .business, isLoading: model.isSaving, isEnabled: model.hasChanges
            ) {
                let saved = await model.save()
                guard saved.isSaved else { return }
                if saved.didTick { onSaved(saved.items) }
                dismiss()
            }
            .accessibilityIdentifier("\(sheet).save")
        }
        .padBottomActionWidth()
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
    }
}
