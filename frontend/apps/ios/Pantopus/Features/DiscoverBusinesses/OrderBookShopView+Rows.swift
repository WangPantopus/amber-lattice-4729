//
//  OrderBookShopView+Rows.swift
//  Pantopus
//
//  Result rows (items, Pantopus businesses, and the nearest places not on Pantopus yet) for `OrderBookShopView`, the
//  action a business's row leads with, and where to look for a person with no home.
//

import SwiftUI

/// What a business's row leads with, and which intents it fits, read only from what the search answers for it: the
/// items the words matched, its featured items' kinds, its categories and whether it takes tasks. The same rule as web's
/// `doorwayIntents.ts` and Android's, word for word.
extension BusinessDiscoverySearchResponse.Item {
    private static let orderKinds: Set<String> = ["menu_item", "product"]
    private static let bookKinds: Set<String> = ["service", "class", "membership"]
    private static let orderWords = [
        "food", "bakery", "baker", "cafe", "caf\u{00E9}", "coffee", "restaurant", "grocery", "catering", "pizza",
        "goods", "retail", "shop", "store"
    ]
    /// Whole words only: "Delivery", "Remodeling" and "Marketing" hold them too.
    private static let orderShops: Set<String> = ["deli", "delis", "market", "markets", "supermarket", "supermarkets"]
    private static let bookWords = [
        "beauty", "salon", "barber", "hair", "nail", "fitness", "gym", "yoga", "massage", "spa", "tutor", "lesson",
        "photograph", "pet", "groom", "child", "clean", "personal"
    ]
    private static let quoteWords = [
        "plumb", "electric", "handyman", "lawn", "landscap", "moving", "mover", "home_services", "home services", "roof",
        "paint", "repair", "contractor", "hvac", "construction", "remodel", "tech"
    ]

    private var kinds: [String] {
        (matchedItems ?? []).compactMap(\.kind) + (catalogPreview ?? []).compactMap(\.kind)
    }

    private func saysOne(of words: [String]) -> Bool {
        let text = (categories + [businessType ?? ""]).joined(separator: " ").lowercased()
        return words.contains { text.contains($0) }
    }

    private var canOrder: Bool {
        (matchedItems ?? []).contains(where: \.isOrderable)
            || !Self.orderKinds.isDisjoint(with: kinds) || saysOne(of: Self.orderWords) || isShop
    }

    private var isShop: Bool {
        (categories + [businessType ?? ""]).contains { kind in
            !Self.orderShops.isDisjoint(with: kind.lowercased().split { !$0.isLetter }.map(String.init))
        }
    }

    private var canBook: Bool {
        (matchedItems ?? []).contains(where: \.bookable)
            || !Self.bookKinds.isDisjoint(with: kinds) || saysOne(of: Self.bookWords)
    }

    private var canQuote: Bool {
        acceptsGigs == true || saysOne(of: Self.quoteWords) || kinds.contains("service")
    }

    /// Whether the business fits the intent picked ("Open now" by its hours).
    func fits(_ intent: OrderBookShopIntent?) -> Bool {
        switch intent {
        case .order: canOrder
        case .book: canBook
        case .quote: canQuote
        case .openNow: isOpenNow == true
        case nil: true
        }
    }

    /// The action its row leads with: the intent's where it fits, else ordering, booking, a quote; nil when nothing is
    /// known. "Sold out" when every matched item to order is out.
    func leadAction(_ intent: OrderBookShopIntent?) -> OrderBookShopView.LeadAction? {
        if intent == .book, canBook { return .book }
        if intent == .quote, canQuote { return .askQuote }
        if canOrder {
            let orderable = (matchedItems ?? []).filter(\.isOrderable)
            return !orderable.isEmpty && orderable.allSatisfy { !$0.inStock } ? .soldOut : .order
        }
        if canBook { return .book }
        return canQuote ? .askQuote : nil
    }
}

extension OrderBookShopView {
    struct Pill {
        let label: String
        let background: Color
        let foreground: Color
    }

    /// What a row leads with (spec 2.1b): "View" only when nothing is known.
    enum LeadAction {
        case order, soldOut, book, askQuote
    }

    func pill(_ action: LeadAction?) -> Pill {
        switch action {
        case .order: Pill(label: "Order", background: Theme.Color.successBg, foreground: Theme.Color.success)
        case .soldOut: Pill(label: "Sold out", background: Theme.Color.errorBg, foreground: Theme.Color.error)
        case .book: Pill(label: "Book", background: Theme.Color.businessBg, foreground: Theme.Color.business)
        case .askQuote: Pill(label: "Ask quote", background: Theme.Color.warningBg, foreground: Theme.Color.warning)
        case nil: Pill(label: "View", background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
        }
    }

    private func leadAction(_ item: BusinessItemSearchResponse.Item) -> LeadAction? {
        if item.match.isOrderable { return item.match.inStock ? .order : .soldOut }
        if item.match.bookable { return .book }
        return item.canAskQuote ? .askQuote : nil
    }

    /// The results as they lie in a page this wide: ↑ ↓ ← → go through them (`listKeys`).
    func resultLines(width: CGFloat) -> [[String]] {
        guard !model.failed, !model.needsPlace else { return [] }
        let columns = resultsAcross(in: width)
        return [model.shownItems.map(\.id), model.shownBusinesses.map(\.id), model.shownListings.map(\.id)]
            .flatMap { $0.inLines(of: columns) }
    }

    /// What a tap on it does.
    func openResult(_ id: String) {
        if let item = model.shownItems.first(where: { $0.id == id }) {
            open(item)
        } else if let business = model.shownBusinesses.first(where: { $0.id == id }) {
            show(business: business.businessUserId, from: business.id)
        } else if let listing = model.shownListings.first(where: { $0.id == id }) {
            open(listing)
        }
    }

    private func open(_ item: BusinessItemSearchResponse.Item) {
        StorefrontOpening.want(.item(item.id), businessId: item.business.id)
        show(business: item.business.id, from: item.id)
    }

    private func open(_ listing: BusinessMapSearchListing) {
        actions.openMap?(.place(listing, around: model.here))
    }

    func itemRow(_ item: BusinessItemSearchResponse.Item) -> some View {
        Button { open(item) } label: {
            row(
                title: item.match.name,
                subtitle: [item.business.name, item.match.priceText, item.business.distanceMiles.map { String(format: "%.1f mi", $0) }]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: pill(leadAction(item)),
                isOpen: opened?.row == item.id
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.item")
    }

    func businessRow(_ business: BusinessDiscoverySearchResponse.Item) -> some View {
        let open = business.isOpenNow == true ? "Open now" : nil
        return Button { show(business: business.businessUserId, from: business.id) } label: {
            row(
                title: business.name,
                subtitle: [String(format: "%.1f mi", business.distanceMiles), open, business.categories.first.map(Self.categoryName)]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: pill(business.leadAction(model.intent)),
                isOpen: opened?.row == business.id
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.business")
    }

    /// A saved category as people read it: the code "home_services" is "Home services"; the owner's own words
    /// ("iPhone repair") stay as they wrote them.
    static func categoryName(_ saved: String) -> String {
        BusinessCategory.label(forLegacySlug: saved) ?? (saved.contains("_") ? BusinessMapWords.kindLabel(saved) : saved)
    }

    /// Results, but none for the intent picked: say so, and the way back to all of them.
    func noneFit(_ intent: OrderBookShopIntent) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("None of these businesses show \u{201C}\(intent.label)\u{201D} yet.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Button { model.intent = nil } label: {
                Text("Show all")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("orderBookShop.showAll")
        }
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderBookShop.noneFit")
    }

    /// "More businesses nearby" (while the business map is on): the nearest places not on Pantopus yet, each opening on
    /// the map, and the rest of them there. "Farther away" when none matched within the distance.
    @ViewBuilder var places: some View {
        if !model.shownListings.isEmpty {
            heading(model.places.areFarther ? "Farther away" : "More businesses nearby")
            resultGrid { ForEach(model.shownListings) { listing in listingRow(listing).listKeyHighlight(listing.id) } }
            link(icon: .map, "See all on the map", identifier: "orderBookShop.seeAll") {
                // With neither words nor a chip, around home rather than where the map was left.
                actions.openMap?(model.mapOpening(words: model.searched) ?? .nearby(words: nil, around: model.here))
            }
            Text(BusinessMapWords.sources)
                .scaledFont(11)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
                .modifier(OrderBookShopLine())
        }
    }

    /// A person with no home whose phone doesn't share where it is: there is nowhere to look around yet.
    var needsPlace: some View {
        VStack(spacing: Spacing.s1) {
            EmptyState(
                icon: .mapPin,
                headline: "Where should we look?",
                subcopy: model.noFix ? "We couldn\u{2019}t find where you are. Try again, or add your home."
                    : "Use your location, or add your home, to see shops and services near you.",
                cta: EmptyState.CTA(title: "Use my location") { await model.useMyLocation() }
            )
            link(icon: .home, "Add your home", identifier: "orderBookShop.addHome") { actions.addHome() }
        }
        // The note keeps its own height, so the link stands right under it.
        .fixedSize(horizontal: false, vertical: true)
        .centeredClearOfFold(minHeight: noteHeight)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderBookShop.needsPlace")
    }

    func link(icon: PantopusIcon, _ words: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 15, color: Theme.Color.primaryInk)
                Text(words)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func listingRow(_ listing: BusinessMapSearchListing) -> some View {
        var whereText: String? = listing.city
        if listing.servesArea {
            whereText = listing.city.map { "Serves \($0)" } ?? "Serves this area"
        } else if let away = listing.distanceM {
            whereText = BusinessMapWords.distance(meters: away)
        }
        let hours = listing.openNow == true ? "Open now" : nil
        return Button { open(listing) } label: {
            row(
                title: listing.name,
                subtitle: [listing.category.map(BusinessMapWords.kindLabel), whereText, hours]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: pill(nil)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.listing")
    }

    /// `isOpen`: its business stands beside the results.
    func row(title: String, subtitle: String, pill: Pill, isOpen: Bool = false) -> some View {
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
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOpen ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        )
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? .isSelected : [])
    }
}
