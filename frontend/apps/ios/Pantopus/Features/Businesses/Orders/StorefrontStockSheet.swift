//
//  StorefrontStockSheet.swift
//  Pantopus
//
//  "Sold out" from the counter (Wave D): everything that can be ordered, each with one switch. What is turned off shows
//  as sold out on the page, the map and a live Moment within seconds.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class StorefrontStockModel {
    struct Item: Identifiable, Equatable {
        let id: String
        let name: String
        var detail: String
        var inStock: Bool
        var groups: [StorefrontModifierGroupDTO] = []
        /// Where each size is counted: what is left of each.
        var counts: CatalogOptionCounts?
        /// What `detail` is made of beside the count, which moves.
        var price: String?
        var source: String?
        var left: Int?

        /// Counted by size with none left: its own switch can't say how many, so the sizes are asked.
        var asksBySize: Bool {
            counts != nil && left == 0
        }
    }

    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var state: State = .loading
    private(set) var items: [Item] = []
    private(set) var busy: Set<String> = []
    private(set) var error: String?
    private let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        do {
            let answer: BusinessCatalogManagedItemsResponse = try await api.request(BusinessCatalogEndpoints.items(businessId: businessId))
            items = answer.items
                .filter { $0.isOrderable == true && $0.status != BusinessCatalogStatus.archived.rawValue }
                .map { Self.item($0) }
            state = .loaded
        } catch {
            guard state != .loaded else { return }
            state = .failed(message: (error as? APIError)?.errorDescription ?? "Couldn't load your items.")
        }
    }

    private static func item(_ read: BusinessCatalogManagedItemDTO) -> Item {
        let price = read.priceCents.map(BusinessMoneyFormat.money)
        let source = CatalogSource.words(read.externalProvider)
        let left = read.trackInventory == true ? read.stockQuantity : nil
        return Item(
            id: read.id,
            name: read.name,
            detail: detail(price: price, left: left, source: source),
            inStock: read.inStock ?? true,
            groups: read.modifiers ?? [],
            counts: read.optionCounts,
            price: price,
            source: source,
            left: left
        )
    }

    private static func detail(price: String?, left: Int?, source: String?) -> String {
        [price, left.map { "\($0) left" }, source].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    /// The counts by size, asked in place of the item's switch. Nil once saved, else the server's words.
    func restock(_ id: String, groupId: String, counts: [CatalogSizeCount]) async -> String? {
        do {
            let _: BusinessCatalogItemEnvelope = try await StorefrontAPI.send(
                BusinessCatalogEndpoints.setSizeCounts(businessId: businessId, itemId: id, groupId: groupId, counts: counts),
                api: api
            )
            await load()
            return nil
        } catch {
            await load()
            return (error as? StorefrontFailure)?.message(or: "Couldn't change that. Try again.") ?? "Couldn't change that. Try again."
        }
    }

    /// With `option`, only that size or extra, and with `count` how many of that size there are now (`seen`: how many it
    /// showed).
    func set(_ id: String, inStock: Bool, option: CatalogItemStockBody.Option? = nil, count: Int? = nil, seen: Int? = nil) async {
        guard let index = items.firstIndex(where: { $0.id == id }), !busy.contains(id) else { return }
        busy.insert(id)
        defer { busy.remove(id) }
        error = nil
        let before = items[index].inStock
        if option == nil { items[index].inStock = inStock }
        do {
            let answer: CatalogItemStockResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.setInStock(
                    businessId: businessId, itemId: id, inStock: inStock, option: option, count: count, seen: seen
                ),
                api: api
            )
            if let now = items.firstIndex(where: { $0.id == id }) {
                items[now].inStock = answer.item.inStock
                items[now].groups = answer.item.modifiers ?? items[now].groups
                items[now].counts = answer.item.optionCounts
                if let tracked = answer.item.trackInventory {
                    items[now].left = tracked ? answer.item.stockQuantity : nil
                    items[now].detail = Self.detail(price: items[now].price, left: items[now].left, source: items[now].source)
                }
            }
        } catch {
            if let now = items.firstIndex(where: { $0.id == id }) { items[now].inStock = before }
            let fallback = "Couldn't change that. Try again."
            self.error = (error as? StorefrontFailure)?.message(or: fallback) ?? fallback
            // It moved meanwhile: the list is read again.
            if count != nil { await load() }
        }
    }
}

/// The till an item is kept in step with, in words.
enum CatalogSource {
    static func words(_ provider: String?) -> String? {
        switch provider {
        case "square": "Synced with Square"
        case "shopify": "Synced with Shopify"
        case "stripe_products": "Synced with Stripe"
        default: nil
        }
    }
}

@MainActor
struct StorefrontStockSheet: View {
    @State private var model: StorefrontStockModel
    @State private var words = ""
    /// The item whose sizes are asked for, in place of its switch.
    @State private var restocking: StorefrontStockModel.Item?
    /// May change items (`catalog.edit`): only then can a count be given for every size at once.
    @State private var editsItems = false
    /// Else the sizes are asked one by one: how often, for each item.
    @State private var askSizes: [String: Int] = [:]
    private let businessId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The sheet's width: on a wide sheet the items sit side by side.
    @State private var width: CGFloat = 0

    init(businessId: String) {
        self.businessId = businessId
        _model = State(initialValue: StorefrontStockModel(businessId: businessId))
    }

    private var found: [StorefrontStockModel.Item] {
        let typed = SearchWords(words)
        return model.items.filter { typed.match($0.name) }
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Sold out")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .accessibilityIdentifier("businessOrders.stock.done")
                    }
                }
        }
        .task { await model.load() }
        .task { editsItems = await BusinessCatalogRights.mayEditItems(of: businessId) }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.stockSheet")
        .closesOnEscape("Done") { dismiss() }
        .presentationSizingPageOnIPad()
        .sheet(item: $restocking) { item in
            if let counts = item.counts {
                CatalogSizeRestockSheet(name: item.name, counts: counts) { entered in
                    await model.restock(item.id, groupId: counts.groupId, counts: entered)
                }
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                if wide {
                    LazyVGrid(columns: Self.cardColumns, spacing: Spacing.s2) {
                        ForEach(0..<6, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.lg) }
                    }
                } else {
                    ForEach(0..<5, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.lg) }
                }
                Spacer()
            }
            .padding(Spacing.s4)
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your items",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .frame(maxHeight: .infinity)
        case .loaded where model.items.isEmpty:
            EmptyState(
                icon: .shoppingBag,
                headline: "Nothing to order yet",
                subcopy: "Items people can order for pickup are listed here, so you can mark one sold out in a tap."
            )
            .frame(maxHeight: .infinity)
        case .loaded:
            let shown = found
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let error = model.error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
                    if model.items.count > 12 {
                        PantopusTextField("Find an item", text: $words, placeholder: "Sourdough", identifier: "businessOrders.stock.search")
                            .frame(maxWidth: WideLayout.isBigScreen ? 480 : .infinity)
                    }
                    if shown.isEmpty {
                        Text("No item by that name. Try another word.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityIdentifier("businessOrders.stock.none")
                    } else if wide, shown.count > 1 {
                        // A wide sheet: each item its own card, side by side, so a long menu is seen at a glance.
                        LazyVGrid(columns: Self.cardColumns, spacing: Spacing.s2) {
                            ForEach(shown) { item in
                                row(item)
                                    // Cards in a row end level.
                                    .frame(maxHeight: .infinity)
                                    .stockCard()
                            }
                        }
                    } else {
                        VStack(spacing: Spacing.s0) {
                            ForEach(shown) { item in
                                row(item)
                                if item.id != shown.last?.id {
                                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, 14)
                                }
                            }
                        }
                        .stockCard()
                    }
                }
                .padding(Spacing.s4)
            }
        }
    }

    /// The sheet's width allows the items side by side.
    private var wide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    private static let cardColumns = [GridItem(.adaptive(minimum: 280), spacing: Spacing.s2, alignment: .top)]

    private func row(_ item: StorefrontStockModel.Item) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            whole(item)
            OptionStockMenu(
                itemId: item.id,
                name: item.name,
                groups: item.groups,
                counts: item.counts,
                isBusy: model.busy.contains(item.id),
                askFirstOut: askSizes[item.id] ?? 0,
                onCount: { count, seen, option in
                    Task { await model.set(item.id, inStock: true, option: option, count: count, seen: seen) }
                },
                onStock: { inStock, option in
                    Task { await model.set(item.id, inStock: inStock, option: option) }
                }
            )
            .padding(.horizontal, 14)
        }
    }

    private func whole(_ item: StorefrontStockModel.Item) -> some View {
        Toggle(isOn: Binding(
            get: { item.inStock },
            set: { new in
                if new, item.asksBySize, editsItems {
                    restocking = item
                } else if new, item.asksBySize {
                    askSizes[item.id, default: 0] += 1
                } else {
                    Task { await model.set(item.id, inStock: new) }
                }
            }
        )) {
            VStack(alignment: .leading, spacing: 1) {
                Text(item.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text([item.inStock ? "In stock" : "Sold out", item.detail].filter { !$0.isEmpty }.joined(separator: " \u{00B7} "))
                    .scaledFont(12.5)
                    .foregroundStyle(item.inStock ? Theme.Color.appTextSecondary : Theme.Color.error)
            }
        }
        .tint(Theme.Color.successSolid)
        .disabled(model.busy.contains(item.id))
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 56)
        .accessibilityIdentifier("businessOrders.stock.\(item.id)")
    }
}

private extension View {
    /// The sheet's card: its surface with a hairline border.
    func stockCard() -> some View {
        background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}
