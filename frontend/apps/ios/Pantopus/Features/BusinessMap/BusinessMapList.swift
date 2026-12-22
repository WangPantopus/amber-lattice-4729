//
//  BusinessMapList.swift
//  Pantopus
//
//  What the business map's sheet holds (plan §2, contract §1 and §7): a chosen business's card, or the list of what the
//  map's box holds (Pantopus businesses first, then the listings, nearest first), or a search's results; zoomed out,
//  how to move in; and the empty states: nothing in view, "Zoom in to see businesses", and no businesses on Pantopus
//  here yet (with Invite).
//

import MapKit
import SwiftUI

/// The listing a card is for: from a pin (with its point) or from a list row (a home-based one has none).
struct BusinessMapListingRef: Equatable {
    let id: String
    let name: String
    let category: String?
    let group: String?
    let coordinate: CLLocationCoordinate2D?
    let openNow: Bool?

    init(_ listing: BusinessMapListing) {
        id = listing.id
        name = listing.name
        category = listing.category
        group = listing.group
        coordinate = CLLocationCoordinate2D(latitude: listing.lat, longitude: listing.lng)
        openNow = listing.openNow
    }

    init(_ found: BusinessMapSearchListing) {
        id = found.id
        name = found.name
        category = found.category
        group = found.group
        coordinate = found.servesArea ? nil : zip(found.lat, found.lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = found.openNow
    }

    init(suggestion: BusinessSuggestion, listingId: String) {
        id = listingId
        name = suggestion.title
        category = suggestion.category
        group = suggestion.group
        coordinate = suggestion.servesArea
            ? nil
            : zip(suggestion.lat, suggestion.lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = suggestion.openNow
    }

    static func == (one: Self, other: Self) -> Bool {
        one.id == other.id
    }
}

private func zip<A, B>(_ one: A?, _ other: B?) -> (A, B)? {
    guard let one, let other else { return nil }
    return (one, other)
}

/// Whose card the sheet shows.
enum BusinessMapCardTarget: Equatable, Identifiable {
    case business(BusinessMapMarker)
    case listing(BusinessMapListingRef)

    init(_ item: BusinessMapItem) {
        switch item {
        case let .business(marker): self = .business(marker)
        case let .listing(listing): self = .listing(BusinessMapListingRef(listing))
        }
    }

    var id: String {
        switch self {
        case let .business(marker): "business-\(marker.businessUserId)"
        case let .listing(ref): "listing-\(ref.id)"
        }
    }
}

struct BusinessMapListContent: View {
    let map: BusinessMapModel
    let list: BusinessMapListModel
    let card: BusinessMapCardTarget?
    let actions: BusinessMapActions
    let onPick: (BusinessMapCardTarget) -> Void
    let onClearFilters: () -> Void
    let onSuggest: () -> Void
    /// "Invite a business" shares. The empty state its share hangs on stays meanwhile, whatever the map reads.
    @State private var inviting = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s0) {
                if let card {
                    cardView(card)
                        .padding(.horizontal, Spacing.s5)
                        .padding(.top, Spacing.s2)
                        .padding(.bottom, Spacing.s6)
                        .id(card.id)
                } else {
                    listView
                }
            }
            .closesKeyboardFirst()
        }
        .scrollDismissesKeyboard(.immediately)
        // A card opens at its top, and back from it the list starts at its own (each its own scroll view).
        .id(card?.id ?? "list")
        .accessibilityIdentifier("businessMap.list")
        .listKeys(keyRows, isOn: card == nil) { $0.open() }
    }

    @ViewBuilder
    private func cardView(_ card: BusinessMapCardTarget) -> some View {
        switch card {
        case let .business(marker):
            BusinessMapBusinessCard(marker: marker, map: map, actions: actions)
        case let .listing(ref):
            BusinessMapListingCard(listing: ref, map: map, actions: actions)
        }
    }

    // MARK: - The list

    @ViewBuilder private var listView: some View {
        if list.findsItems {
            itemsView
        } else {
            businessesView
        }
    }

    /// "Items nearby" (Wave D): what matches the search among everything people sell here.
    @ViewBuilder private var itemsView: some View {
        if !list.isSearching {
            EmptyState(
                icon: .shoppingBag,
                headline: "What are you looking for?",
                subcopy: "Search for what you want to buy or book nearby, like sourdough, a latte or a haircut."
            )
            .padding(.top, Spacing.s6)
        } else if list.items.isEmpty, list.loading {
            ForEach(0..<4, id: \.self) { _ in BusinessMapRowSkeleton() }
        } else if list.items.isEmpty, list.failed {
            EmptyState(
                icon: .wifiOff,
                headline: "Couldn\u{2019}t search items",
                subcopy: "Check your connection and try again.",
                cta: .init(title: "Try again") { list.retry() }
            )
            .padding(.top, Spacing.s6)
        } else if list.items.isEmpty {
            EmptyState(
                icon: .searchX,
                headline: "Nothing for \u{201C}\(list.searched ?? "")\u{201D} nearby yet",
                subcopy: "Try another word, or move the map and search that area.",
                cta: .init(title: "Clear the search") { list.clearSearch(in: map.box) }
            )
            .padding(.top, Spacing.s6)
        } else {
            ForEach(list.items) { item in
                BusinessItemRow(item: item) { open(item) }
                    .listKeyHighlight(item.id, cornerRadius: 0)
                    .onAppear { if item.id == list.items.last?.id { list.loadMore() } }
            }
            if list.failed {
                retryRow
            } else if list.hasMore {
                BusinessMapRowSkeleton().id("items-\(list.items.count)").onAppear { list.loadMore() }
            }
        }
    }

    @ViewBuilder private var businessesView: some View {
        if !inviting, !list.isSearching, map.mode == .zoomIn {
            EmptyState(
                icon: .search,
                headline: "Zoom in to see businesses",
                subcopy: "Move in on a town, or search for a kind or a name."
            )
            .padding(.top, Spacing.s6)
        } else if !inviting, !list.isSearching, map.mode == .cells {
            Text("Tap a circle to move in, or search for a kind or a name.")
                .pulseFont(sized: 14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
            ForEach(map.markers) { marker in row(.business(marker)) }
        } else if !inviting, isEmpty, list.loading || map.mode == .loading {
            ForEach(0..<4, id: \.self) { _ in BusinessMapRowSkeleton() }
        } else if !inviting, isEmpty, list.failed {
            EmptyState(
                icon: .wifiOff,
                headline: "Couldn\u{2019}t load businesses",
                subcopy: "Check your connection and try again.",
                cta: .init(title: "Try again") { list.retry() }
            )
            .padding(.top, Spacing.s6)
        } else if inviting || isEmpty {
            empty.padding(.top, Spacing.s6)
            suggestRow
        } else {
            if list.isSearching {
                ForEach(list.results) { result in
                    Group {
                        if let marker = marker(of: result) {
                            row(.business(marker))
                        } else {
                            BusinessMapRow(result: result, map: map) { actions.openBusiness(result.businessUserId) }
                                .listKeyHighlight(result.id, cornerRadius: 0)
                        }
                    }
                    .onAppear { if list.listings.isEmpty, result.id == list.results.last?.id { list.loadMore() } }
                }
            } else {
                ForEach(inView) { marker in row(.business(marker)) }
            }
            ForEach(list.listings) { found in
                row(.listing(BusinessMapListingRef(found)), servesArea: found.servesArea, city: found.city)
                    .onAppear { if found.id == list.listings.last?.id { list.loadMore() } }
            }
            if list.failed {
                retryRow
            } else if list.loading, list.listings.isEmpty {
                // The listings of this area, still being read under the Pantopus businesses the map already holds.
                BusinessMapRowSkeleton()
            } else if list.hasMore {
                // A new row for each page, so reaching it again asks for the next one.
                BusinessMapRowSkeleton().id("more-\(list.listings.count)-\(list.results.count)").onAppear { list.loadMore() }
            }
            suggestRow
            if let sources = map.attribution {
                BusinessMapSmallLine(text: sources)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s4)
            }
        }
    }

    /// Subtle footer CTA to suggest a missing storefront (business-catalog-v2 Step 6a).
    private var suggestRow: some View {
        Button(action: onSuggest) {
            Text("Missing a local business? Suggest it")
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .center)
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .accessibilityIdentifier("businessMap.list.suggest")
    }

    /// Under the rows the list has: the rest didn't come.
    private var retryRow: some View {
        Button { list.retry() } label: {
            Text("Couldn\u{2019}t load more businesses \u{00B7} Try again")
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("businessMap.list.retry")
    }

    /// Following the map, its Pantopus businesses are exactly the ones it holds (verified first), as its header counts them.
    var inView: [BusinessMapMarker] {
        map.markers.sorted { $0.verified && !$1.verified }
    }

    /// Nothing to list: the search's own answer, or what the map holds and the listings of its box.
    private var isEmpty: Bool {
        (list.isSearching ? list.results.isEmpty : map.markers.isEmpty) && list.listings.isEmpty
    }

    private func row(_ target: BusinessMapCardTarget, servesArea: Bool = false, city: String? = nil) -> some View {
        let id: String
        var matched: [MatchedCatalogItemDTO] = []
        switch target {
        case let .business(marker):
            id = marker.id
            matched = list.matched(marker.businessUserId)
        case let .listing(ref):
            id = ref.id
        }
        return BusinessMapRow(target: target, map: map, servesArea: servesArea, city: city, matched: matched) { onPick(target) }
            .listKeyHighlight(id, cornerRadius: 0)
    }

    @ViewBuilder private var empty: some View {
        if let searched = list.searched {
            EmptyState(
                icon: .searchX,
                headline: "Nothing for \u{201C}\(searched)\u{201D} here",
                subcopy: "Try another word, or move the map and search that area.",
                cta: .init(title: "Clear the search") { list.clearSearch(in: map.box) }
            )
        } else if map.filters.onPantopus || map.filters.verified {
            EmptyState(
                icon: .store,
                headline: "No businesses on Pantopus here yet",
                subcopy: "Know one nearby? Invite them to make their free page. Pantopus sends nothing.",
                cta: .init(title: "Invite a business") { inviting = true }
            )
            // Over the button, its last line: the share opens from there.
            .overlay(alignment: .bottom) {
                Color.clear
                    .frame(height: 44)
                    .allowsHitTesting(false)
                    .systemShareSheet(isPresented: $inviting, detents: [.medium, .large]) {
                        [BusinessMapOpen.inviteText(name: "")].compactMap { $0 }
                    }
                    .onDisappear { inviting = false }
            }
        } else if !map.filters.isEmpty {
            EmptyState(
                icon: .filter,
                headline: "Nothing matches here",
                subcopy: "Move the map, or clear the chips to see every business.",
                cta: .init(title: "Clear the chips") { onClearFilters() }
            )
        } else {
            EmptyState(
                icon: .mapPin,
                headline: "No businesses in view",
                subcopy: "Move the map or zoom out to see more."
            )
        }
    }
}

/// One business in the list: its pin's look, its name, and its kind, distance and hours.
struct BusinessMapRow: View {
    private let name: String
    private let group: BusinessMapGroup
    private let onPantopus: Bool
    /// A live Moment the person may see (contract §11).
    private var live = false
    private let line: String
    /// What of its catalog matched the search (Wave D).
    private let matched: [MatchedCatalogItemDTO]
    private let action: () -> Void

    init(
        target: BusinessMapCardTarget,
        map: BusinessMapModel,
        servesArea: Bool,
        city: String?,
        matched: [MatchedCatalogItemDTO] = [],
        action: @escaping () -> Void
    ) {
        self.matched = matched
        switch target {
        case let .business(marker):
            let item = BusinessMapItem.business(marker)
            name = marker.name
            group = item.group
            onPantopus = true
            live = item.hasLiveMoment
            line = Self.line(kind: item.kind, distance: map.distanceLine(to: item.coordinate), open: marker.isOpenNow, area: nil)
        case let .listing(ref):
            name = ref.name
            group = BusinessMapGroup(key: ref.group)
            onPantopus = false
            let area = servesArea ? ["Serves this area", city].compactMap { $0 }.joined(separator: " \u{00B7} ") : nil
            line = Self.line(
                kind: ref.category.map(BusinessMapWords.kindLabel) ?? group.label,
                distance: map.distanceLine(to: ref.coordinate),
                open: ref.openNow,
                area: area
            )
        }
        self.action = action
    }

    /// A Pantopus business the map holds no point for: its page opens.
    init(result: BusinessDiscoverySearchResponse.Item, map _: BusinessMapModel, action: @escaping () -> Void) {
        matched = result.matchedItems ?? []
        name = result.name
        group = .other
        onPantopus = true
        let place = [result.city, result.state].compactMap { $0 }.joined(separator: ", ")
        line = Self.line(
            kind: result.categories.first.map(BusinessMapWords.kindLabel) ?? "Business",
            distance: String(format: "%.1f mi", result.distanceMiles),
            open: result.isOpenNow,
            area: place.isEmpty ? nil : place
        )
        self.action = action
    }

    private static func line(kind: String, distance: String?, open: Bool?, area: String?) -> String {
        [kind, area ?? distance, open == true ? "Open now" : nil].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    if onPantopus {
                        Circle().fill(Theme.Color.primarySolid)
                        Text(String(name.prefix(1)).uppercased())
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.white)
                    } else {
                        Circle().fill(group.color)
                        Icon(group.icon, size: 16, strokeWidth: 2.2, color: .white)
                    }
                }
                .frame(width: 40, height: 40)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .pulseFont(sized: 15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                    if onPantopus {
                        HStack(spacing: Spacing.s2) {
                            Text("On Pantopus")
                                .pulseFont(sized: 12, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                            if live {
                                Text("Live Moment")
                                    .pulseFont(sized: 12, weight: .semibold)
                                    .foregroundStyle(Theme.Color.primaryInk)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 1)
                                    .background(Capsule().fill(Theme.Color.primary50))
                            }
                        }
                    }
                    Text(line)
                        .pulseFont(sized: 13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                    if !matched.isEmpty { BusinessMatchedItems(items: matched) }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .frame(minHeight: 60)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessMap.row")
    }
}

/// A row's shape while the list's read is out.
struct BusinessMapRowSkeleton: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 6) {
                RoundedRectangle(cornerRadius: Radii.xs).fill(Theme.Color.appSurfaceSunken).frame(width: 160, height: 13)
                RoundedRectangle(cornerRadius: Radii.xs).fill(Theme.Color.appSurfaceSunken).frame(width: 110, height: 11)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 10)
        .accessibilityHidden(true)
    }
}
