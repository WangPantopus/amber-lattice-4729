//
//  OrderBookShopView.swift
//  Pantopus
//
//  "Order, book & shop" (Navigation & UX Simplification, founder 2026-12-20, spec 2.1b): the one door into local
//  commerce, behind 🔍 on Today and Pulse, Today's 🛍 Order & Book pill and the side menu's "Order, book & shop". A
//  search box ("Search food, items, services, or businesses…") with the business map one tap away while `business_map`
//  is on; four intent chips (Order pickup · Book a service · Ask for a quote · Open now); the person's own shortcuts
//  only when there are some (Order again, punch cards); then what matches: items with an unmistakable action pill
//  (Order · Book · Ask quote · Sold out) and businesses. Every read is one the app already makes (business search,
//  item search, the person's orders and punch cards); a failed one leaves its part out. Global search (people, homes,
//  tasks) stays one tap away at the end of the results.
//

import SwiftUI

/// An intent chip of "Order, book & shop".
enum OrderBookShopIntent: String, CaseIterable, Hashable {
    case order
    case book
    case quote
    case openNow

    var label: String {
        switch self {
        case .order: "Order pickup"
        case .book: "Book a service"
        case .quote: "Ask for a quote"
        case .openNow: "Open now"
        }
    }

    /// The pill a business row wears under this intent.
    var businessPill: String {
        switch self {
        case .order: "Order"
        case .book: "Book"
        case .quote: "Ask quote"
        case .openNow: "Open"
        }
    }
}

@Observable
@MainActor
final class OrderBookShopModel {
    var query = ""
    var intent: OrderBookShopIntent?
    private(set) var businesses: [BusinessDiscoverySearchResponse.Item] = []
    private(set) var listings: [BusinessMapSearchListing] = []
    private(set) var items: [BusinessItemSearchResponse.Item] = []
    private(set) var loading = false
    private(set) var failed = false
    /// The person's earlier orders that can be ordered again, one per business (at most three).
    private(set) var orderAgain: [StorefrontOrderDTO] = []
    /// The person's punch cards with something on them.
    private(set) var punchCards: [LoyaltyCardDTO] = []
    /// The query the results are for (items need two letters).
    private(set) var searched = ""
    private var reads = 0
    private var debounceTask: Task<Void, Never>?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Items matching the intent: orderable, bookable, quotable, or at a business open now.
    var shownItems: [BusinessItemSearchResponse.Item] {
        items.filter { item in
            switch intent {
            case .order: item.match.isOrderable
            case .book: item.match.bookable
            case .quote: item.canAskQuote
            case .openNow: item.business.openNow == true
            case nil: true
            }
        }
    }

    var shownBusinesses: [BusinessDiscoverySearchResponse.Item] {
        intent == .openNow ? businesses.filter { $0.isOpenNow == true } : businesses
    }

    var shownListings: [BusinessMapSearchListing] {
        intent == .openNow ? listings.filter { $0.openNow == true } : listings
    }

    /// Debounced search as the user types (250 ms); Submit bypasses debounce.
    func scheduleSearch() {
        debounceTask?.cancel()
        debounceTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, let self else { return }
            await self.search(cancellingDebounce: false)
        }
    }

    func clearQuery() {
        debounceTask?.cancel()
        query = ""
        Task { await search() }
    }

    /// The shortcuts, read once a visit: both are extra.
    func loadShortcuts() async {
        async let pastRead: MyStorefrontOrdersResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.myOrders(status: "past"), api: api
        )
        async let cardsRead: MyLoyaltyCardsResponse? = try? await StorefrontAPI.send(LoyaltyEndpoints.mine(), api: api)
        let (past, cards) = await (pastRead, cardsRead)
        if let past {
            var seen = Set<String>()
            let again = past.orders.filter { order in
                order.items.contains { $0.catalogItemId != nil } && seen.insert(order.business.id).inserted
            }
            orderAgain = Array(again.prefix(3))
        }
        if let cards { punchCards = cards.cards }
    }

    /// Reads what matches: businesses + catalog listings (with the query, near the person's home), and items once there are two letters.
    func search(cancellingDebounce: Bool = true) async {
        if cancellingDebounce { debounceTask?.cancel() }
        reads += 1
        let read = reads
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        loading = true
        failed = false
        let client = api
        let openNow = intent == .openNow
        let includeListings = BusinessMapFlags.shared.isOn && !text.isEmpty
        async let businessRead: BusinessMapSearchResponse? = try? await client.request(
            BusinessDiscoveryEndpoints.search(
                q: text.isEmpty ? nil : text,
                sort: text.isEmpty ? "distance" : nil,
                openNow: openNow,
                listings: includeListings
            )
        )
        async let itemsRead = Self.items(matching: text, api: client)
        let (found, matched) = await (businessRead, itemsRead)
        guard read == reads else { return }
        loading = false
        searched = text
        businesses = found?.results ?? []
        listings = includeListings ? (found?.listings ?? []) : []
        items = matched?.items ?? []
        failed = found == nil && matched == nil
    }

    /// Items need two letters; nil when there are fewer or the search fails.
    private static func items(matching text: String, api: APIClient) async -> BusinessItemSearchResponse? {
        guard text.count >= 2 else { return nil }
        return try? await StorefrontAPI.send(
            StorefrontEndpoints.searchItems(q: text, latitude: nil, longitude: nil, radiusMiles: nil), api: api
        )
    }
}

/// Where the doorway's rows go, given by the stack that shows it.
struct OrderBookShopActions {
    let openBusiness: @MainActor (String) -> Void
    /// The business map; nil while `business_map` is off.
    let openMap: (@MainActor () -> Void)?
    /// Global search (people, homes, tasks too).
    let openSearch: @MainActor () -> Void
    /// The person's punch cards ("Orders, bookings & rewards" → Rewards).
    let openRewards: @MainActor () -> Void
}

struct OrderBookShopView: View {
    let actions: OrderBookShopActions
    @State private var model = OrderBookShopModel()
    @State private var asking = false
    @FocusState private var fieldFocused: Bool

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                searchBox
                chips
                shortcuts
                if model.intent == .quote, DispatchFlags.shared.isOn {
                    dispatchCard
                }
                results
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await model.search() }
        .background(Theme.Color.appBg)
        .navigationTitle("Order, book & shop")
        .navigationBarTitleDisplayMode(.inline)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task {
            async let shortcuts: Void = model.loadShortcuts()
            async let first: Void = model.search()
            _ = await (shortcuts, first)
        }
        .onChange(of: model.intent) { _, _ in Task { await model.search() } }
        .onChange(of: model.query) { _, _ in model.scheduleSearch() }
        .sheet(isPresented: $asking) {
            DispatchNeedSheet(homeId: nil) { asking = false }
        }
        .accessibilityIdentifier("orderBookShop")
    }

    // MARK: Search box

    private var searchBox: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 17, color: Theme.Color.appTextMuted)
                    .allowsHitTesting(false)
                TextField("Search food, items, services, or businesses\u{2026}", text: $model.query)
                    .focused($fieldFocused)
                    .submitLabel(.search)
                    .onSubmit { Task { await model.search() } }
                    .font(.system(size: 15))
                    .accessibilityIdentifier("orderBookShop.field")
                if !model.query.isEmpty {
                    Button { model.clearQuery() } label: {
                        Icon(.x, size: 15, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
                            .frame(width: 28, height: 28)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                    .accessibilityIdentifier("orderBookShop.clear")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .typesInFieldOnTap($fieldFocused)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            if let openMap = actions.openMap {
                Button { openMap() } label: {
                    HStack(spacing: 5) {
                        Icon(.map, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                        Text("Map")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Business map")
                .accessibilityIdentifier("orderBookShop.map")
            }
        }
    }

    // MARK: Intent chips

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(OrderBookShopIntent.allCases, id: \.self) { intent in
                    let on = model.intent == intent
                    Button {
                        model.intent = on ? nil : intent
                    } label: {
                        Text(intent.label)
                            .scaledFont(13.5, weight: .semibold)
                            .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .padding(.horizontal, Spacing.s3)
                            .frame(minHeight: 34)
                            .background(on ? Theme.Color.primarySolid : Theme.Color.appSurface, in: Capsule())
                            .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                            .hitArea(vertical: 5)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("orderBookShop.intent.\(intent.rawValue)")
                }
            }
            .padding(.vertical, 2)
        }
        .scrollClipDisabled()
    }

    // MARK: Shortcuts (only when there are some)

    @ViewBuilder private var shortcuts: some View {
        if !model.orderAgain.isEmpty || !model.punchCards.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(model.orderAgain) { order in
                        let text = "Order again \u{00B7} \(order.business.name)"
                        shortcut(icon: .rotateCcw, text: text, identifier: "orderBookShop.orderAgain") {
                            StorefrontReorder.start(order)
                        }
                    }
                    ForEach(model.punchCards, id: \.id) { card in
                        let progress = card.progress.text ?? "\(card.progress.value) of \(card.program.target)"
                        shortcut(icon: .ribbon, text: "\(card.business.name) \u{00B7} \(progress)", identifier: "orderBookShop.punchCard") {
                            actions.openRewards()
                        }
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollClipDisabled()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("orderBookShop.shortcuts")
        }
    }

    private func shortcut(icon: PantopusIcon, text: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: Theme.Color.business)
                Text(text)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .background(Theme.Color.businessBg, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    // MARK: "What do you need?" (Ask for a quote, while it is on)

    private var dispatchCard: some View {
        Button { asking = true } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.sparkles, size: 18, strokeWidth: 2.2, color: Theme.Color.magic)
                VStack(alignment: .leading, spacing: 2) {
                    Text("What do you need?")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Ask Pantopus to match local pros, privately")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.magicBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.dispatch")
    }

    // MARK: Results

    @ViewBuilder private var results: some View {
        if model.loading, model.businesses.isEmpty, model.items.isEmpty, model.listings.isEmpty {
            ForEach(0..<3, id: \.self) { _ in Shimmer(height: 76, cornerRadius: Radii.lg) }
        } else if model.failed {
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't search right now",
                subcopy: "Check your connection and try again.",
                cta: EmptyState.CTA(title: "Try again") { await model.search() }
            )
        } else {
            if !model.shownItems.isEmpty {
                heading("Items")
                ForEach(model.shownItems) { item in itemRow(item) }
            }
            if !model.shownBusinesses.isEmpty {
                heading(model.searched.isEmpty ? "Businesses near you" : "Businesses on Pantopus")
                ForEach(model.shownBusinesses) { business in businessRow(business) }
            }
            if !model.shownListings.isEmpty {
                heading("More nearby businesses")
                ForEach(model.shownListings) { listing in listingRow(listing) }
            }
            if model.shownItems.isEmpty, model.shownBusinesses.isEmpty, model.shownListings.isEmpty, !model.loading {
                Text(model.searched.isEmpty
                    ? "No businesses nearby yet."
                    : "Nothing matches \u{201C}\(model.searched)\u{201D} here yet.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityIdentifier("orderBookShop.empty")
            }
            Button { actions.openSearch() } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.search, size: 15, color: Theme.Color.primaryInk)
                    Text("Search people, homes and more")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("orderBookShop.globalSearch")
        }
    }

    private func heading(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold))
            .kerning(0.9)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.top, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
    }
}

private extension OrderBookShopView {
    struct Pill {
        let label: String
        let background: Color
        let foreground: Color
    }

    func pill(_ item: BusinessItemSearchResponse.Item) -> Pill {
        if item.match.isOrderable {
            return item.match.inStock
                ? Pill(label: "Order", background: Theme.Color.successBg, foreground: Theme.Color.success)
                : Pill(label: "Sold out", background: Theme.Color.errorBg, foreground: Theme.Color.error)
        }
        if item.match.bookable { return Pill(label: "Book", background: Theme.Color.businessBg, foreground: Theme.Color.business) }
        if item.canAskQuote {
            return Pill(label: "Ask quote", background: Theme.Color.warningBg, foreground: Theme.Color.warningStrong)
        }
        return Pill(label: "View", background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
    }

    func itemRow(_ item: BusinessItemSearchResponse.Item) -> some View {
        Button {
            StorefrontOpening.want(.item(item.id), businessId: item.business.id)
            actions.openBusiness(item.business.id)
        } label: {
            row(
                title: item.match.name,
                subtitle: [item.business.name, item.match.priceText, item.business.distanceMiles.map { String(format: "%.1f mi", $0) }]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: pill(item)
            )
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.item")
    }

    func businessRow(_ business: BusinessDiscoverySearchResponse.Item) -> some View {
        let open = business.isOpenNow == true ? "Open now" : nil
        let label = model.intent?.businessPill ?? "View"
        return Button { actions.openBusiness(business.businessUserId) } label: {
            row(
                title: business.name,
                subtitle: [String(format: "%.1f mi", business.distanceMiles), open, business.categories.first]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: Pill(label: label, background: Theme.Color.primary50, foreground: Theme.Color.primaryInk)
            )
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.business")
    }

    func listingRow(_ listing: BusinessMapSearchListing) -> some View {
        let dist = listing.distanceM.map { BusinessMapWords.distance(meters: $0) }
        let whereText = listing.servesArea ? (listing.city.map { "Serves \($0)" } ?? "Serves this area") : (dist ?? listing.city)
        let open = listing.openNow == true ? "Open now" : nil
        return Button { actions.openMap?() } label: {
            row(
                title: listing.name,
                subtitle: [listing.category, whereText, open].compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: Pill(label: "On map", background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
            )
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.listing")
    }

    func row(title: String, subtitle: String, pill: Pill) -> some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(pill.label)
                .scaledFont(12.5, weight: .bold)
                .foregroundStyle(pill.foreground)
                .padding(.horizontal, 10)
                .frame(minHeight: 28)
                .background(pill.background, in: Capsule())
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
