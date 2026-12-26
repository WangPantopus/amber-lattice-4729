//
//  StorefrontOrderableSheet.swift
//  Pantopus
//
//  What people can order (as `WhatPeopleCanOrder.tsx` on the web): while a business takes orders, how much of its page
//  can't be ordered, and a list to tick. None starts ticked: one kept off on purpose looks like one nobody has thought
//  about, and only the owner knows which comes in sizes.
//

import Observation
import SwiftUI

/// On the Orders screen, while ordering is on. Nothing from a server that doesn't say.
struct StorefrontOrderableNotice: View {
    let businessId: String
    let settings: CommerceSettingsDTO?
    let onChoose: @MainActor () -> Void
    /// Someone who may change items but not the settings (an Editor): asked of the server, for them alone.
    @State private var editsItems = false

    var body: some View {
        if let settings, settings.orderingEnabled, let orderable = settings.orderableItems {
            let ready = settings.itemsToTurnOn ?? 0
            let incomplete = settings.itemsNeedingChoices ?? 0
            let mayChoose = settings.canEdit || editsItems
            Group {
                if orderable == 0 {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        StorefrontNotice(
                            icon: .alertTriangle,
                            title: "Nothing on your page can be ordered yet",
                            text: Self.why(ready: ready, incomplete: incomplete, mayChoose: mayChoose),
                            tone: .warning
                        )
                        if ready + incomplete > 0, mayChoose {
                            PantopusButton(title: ready > 0 ? "Choose what people can order" : "See which", kind: .business) {
                                onChoose()
                            }
                            .accessibilityIdentifier("businessOrders.chooseOrderable")
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("businessOrders.nothingOrderable")
                } else if ready + incomplete > 0 {
                    someLeft(ready + incomplete, mayChoose: mayChoose)
                }
            }
            .task(id: ready + incomplete > 0 && !settings.canEdit) {
                guard ready + incomplete > 0, !settings.canEdit else { return }
                editsItems = await BusinessCatalogRights.mayEditItems(of: businessId)
            }
        }
    }

    private func someLeft(_ count: Int, mayChoose: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            Text("\(Self.items(count)) on your page can't be ordered yet.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if mayChoose {
                Button { onChoose() } label: {
                    Text("Choose").frame(minHeight: 44).pointerClickArea().pointerHighlightsWords()
                }
                .scaledFont(13.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .accessibilityIdentifier("businessOrders.chooseOrderable")
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    static func items(_ count: Int) -> String {
        count == 1 ? "1 item" : "\(count) items"
    }

    private static func why(ready: Int, incomplete: Int, mayChoose: Bool) -> String {
        guard ready + incomplete > 0 else {
            return "People can order products and menu items that have one price of at least $0.50. Add one, or give an item one price."
        }
        let when = mayChoose ? "as soon as you say so" : "once the owner or an admin says so"
        return [
            ready > 0 ? "\(items(ready)) can be ordered \(when)." : nil,
            incomplete > 0 ? "\(items(incomplete)) need\(incomplete == 1 ? "s" : "") sizes, colors or other choices first." : nil
        ].compactMap { $0 }.joined(separator: " ")
    }
}

@Observable
@MainActor
final class StorefrontOrderableModel {
    struct Item: Identifiable, Equatable {
        let id: String
        let name: String
        let price: String
    }

    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var state: State = .loading
    /// People could order these as they are.
    private(set) var ready: [Item] = []
    /// Their sizes or colors have to be added first.
    private(set) var incomplete: [Item] = []
    private(set) var ticked: Set<String> = []
    private(set) var isSaving = false
    private(set) var error: String?
    /// Items one change may name (the server's limit).
    private static let mostAtOnce = 500
    private let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    var isEveryTicked: Bool {
        !ready.isEmpty && ticked.count == ready.count
    }

    func load() async {
        do {
            let active = BusinessCatalogStatus.active.rawValue
            let items = try await BusinessCatalogPages.items(businessId: businessId, status: active, client: api)
            let off = items.filter(Self.isOneAndOff)
            ready = off.filter { !Self.needsChoices($0) }.map(Self.item)
            incomplete = off.filter(Self.needsChoices).map(Self.item)
            ticked.formIntersection(ready.map(\.id))
            state = .loaded
        } catch {
            guard state != .loaded else { return }
            state = .failed(message: (error as? APIError)?.errorDescription ?? "Couldn't load your items.")
        }
    }

    func toggle(_ id: String) {
        if ticked.remove(id) == nil { ticked.insert(id) }
    }

    func toggleEvery() {
        ticked = isEveryTicked ? [] : Set(ready.map(\.id))
    }

    /// Lets people order what is ticked; nil when it wasn't saved.
    func save() async -> ItemsMadeOrderableResponse? {
        let chosen = ready.map(\.id).filter(ticked.contains)
        guard !isSaving, !chosen.isEmpty else { return nil }
        isSaving = true
        defer { isSaving = false }
        error = nil
        do {
            var updated = 0
            var last: ItemsMadeOrderableResponse?
            for start in stride(from: 0, to: chosen.count, by: Self.mostAtOnce) {
                let part = Array(chosen[start..<min(start + Self.mostAtOnce, chosen.count)])
                let answer: ItemsMadeOrderableResponse = try await StorefrontAPI.send(
                    StorefrontEndpoints.makeOrderable(businessId: businessId, itemIds: part), api: api
                )
                updated += answer.updated
                last = answer
            }
            return last.map { ItemsMadeOrderableResponse(updated: updated, settings: $0.settings) }
        } catch {
            let fallback = "Couldn't save that. Try again."
            self.error = (error as? StorefrontFailure)?.message(or: fallback) ?? fallback
            await load()
            return nil
        }
    }

    /// On the page, one price, and not switched on: the server's own rule (`businessCommerce/orderableItems.js`).
    private static func isOneAndOff(_ item: BusinessCatalogManagedItemDTO) -> Bool {
        item.status == BusinessCatalogStatus.active.rawValue && item.isOrderable != true
            && [BusinessCatalogKind.product.rawValue, BusinessCatalogKind.menuItem.rawValue].contains(item.kind)
            && (item.priceCents ?? 0) >= 50 && (item.priceMaxCents ?? 0) == 0
    }

    private static func needsChoices(_ item: BusinessCatalogManagedItemDTO) -> Bool {
        item.details?.choicesLeftOut == true && item.modifiers?.isEmpty != false
    }

    private static func item(_ item: BusinessCatalogManagedItemDTO) -> Item {
        Item(id: item.id, name: item.name, price: item.priceCents.map(BusinessMoneyFormat.money) ?? "")
    }
}

@MainActor
struct StorefrontOrderableSheet: View {
    @State private var model: StorefrontOrderableModel
    private let onSaved: @MainActor (ItemsMadeOrderableResponse) -> Void
    @Environment(\.dismiss) private var dismiss

    init(businessId: String, onSaved: @escaping @MainActor (ItemsMadeOrderableResponse) -> Void) {
        _model = State(initialValue: StorefrontOrderableModel(businessId: businessId))
        self.onSaved = onSaved
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("What people can order")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }
                            .disabled(model.isSaving)
                            .accessibilityIdentifier("businessOrders.orderable.close")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { if !model.ready.isEmpty { bottom } }
        }
        .task { await model.load() }
        // On a big screen a tap beside it would drop what is ticked: Close does that.
        .keepsTypedWords(!model.ticked.isEmpty, isBusy: model.isSaving)
        .accessibilityIdentifier("businessOrders.orderableSheet")
        .closesOnEscape("Close", enabled: model.ticked.isEmpty && !model.isSaving) { dismiss() }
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
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your items",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .centeredClearOfFold()
        case .loaded where model.ready.isEmpty && model.incomplete.isEmpty:
            EmptyState(
                icon: .checkCircle,
                headline: "Nothing is left to switch on",
                subcopy: "Everything on your page with one price can be ordered."
            )
            .centeredClearOfFold()
        case .loaded:
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if !model.ready.isEmpty {
                        words("""
                        These can't be ordered yet. Tick the ones people can order for pickup. \
                        Something that comes in sizes or colors? Leave it, and add its choices in your catalog.
                        """)
                    }
                    if model.ready.count > 1 {
                        Button { model.toggleEvery() } label: {
                            Text(model.isEveryTicked ? "Untick all" : "Tick all \(model.ready.count)")
                                .frame(minHeight: 44)
                                .pointerClickArea()
                                .pointerHighlightsWords()
                        }
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("businessOrders.orderable.all")
                    }
                    if !model.ready.isEmpty { card(model.ready) { row($0) } }
                    if !model.incomplete.isEmpty {
                        Text("Add their choices first")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        words("""
                        Their sizes or colors couldn't be imported, so people couldn't say which one they want. \
                        In your catalog, open one, turn on \u{201C}Order for pickup\u{201D} and add its choices.
                        """)
                        card(model.incomplete) { named($0) }
                    }
                }
                .readableWidth()
                .padding(Spacing.s4)
                // The page's color reaches a wide sheet's sides.
                .frame(maxWidth: .infinity)
            }
        }
    }

    private var bottom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = model.error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
            PantopusButton(title: buttonTitle, kind: .business, isLoading: model.isSaving) {
                guard let saved = await model.save() else { return }
                onSaved(saved)
                dismiss()
            }
            .disabled(model.ticked.isEmpty)
            .accessibilityIdentifier("businessOrders.orderable.save")
        }
        .padBottomActionWidth()
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
    }

    private var buttonTitle: String {
        switch model.ticked.count {
        case 0: "Tick what people can order"
        case 1: "Let people order this item"
        default: "Let people order these \(model.ticked.count)"
        }
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func card(
        _ items: [StorefrontOrderableModel.Item],
        @ViewBuilder row: @escaping (StorefrontOrderableModel.Item) -> some View
    ) -> some View {
        VStack(spacing: Spacing.s0) {
            ForEach(items) { item in
                row(item)
                if item.id != items.last?.id {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, 14)
                }
            }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private func row(_ item: StorefrontOrderableModel.Item) -> some View {
        let isTicked = model.ticked.contains(item.id)
        return Button { model.toggle(item.id) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(isTicked ? .checkCircle : .circle, size: 22, color: isTicked ? Theme.Color.business : Theme.Color.appTextMuted)
                named(item, inset: Spacing.s0)
            }
            .padding(.leading, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.isSaving)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isTicked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("businessOrders.orderable.\(item.id)")
    }

    private func named(_ item: StorefrontOrderableModel.Item, inset: CGFloat = 14) -> some View {
        HStack(spacing: Spacing.s2) {
            Text(item.name)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Text(item.price)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.leading, inset)
        .padding(.trailing, 14)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 52)
    }
}
