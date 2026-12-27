//
//  MarketplaceViewModel.swift
//  Pantopus
//
//  Backs the Marketplace tab (Hub → Marketplace pillar). Fetches
//  `GET /api/listings/nearby` with the active layer + free filter and
//  projects each row into `MarketplaceCardContent`.
//

// swiftlint:disable cyclomatic_complexity

import Foundation
import Observation

@Observable
@MainActor
public final class MarketplaceViewModel {
    public private(set) var state: MarketplaceState = .loading
    public private(set) var activeCategory: MarketplaceCategory = .all
    public private(set) var radiusMiles: Double
    public var searchText: String = ""
    /// The words the grid answers, on every page of it: what is typed after them waits for the Search key.
    private var searchedWords = ""
    /// What a saved search is narrowed by that the chips don't offer: a category, a price, "Wanted".
    private(set) var extras = ItemSearchFilters()
    /// Where the grid looks from; nil until that is known.
    private(set) var area: SearchArea?
    let savedSearches: SavedItemSearches

    /// True until the first fetch resolves — drives the cold-load
    /// skeleton chrome (search bar + chips shimmer alongside the grid,
    /// per the A08 loading frame).
    public private(set) var hasLoadedOnce = false

    /// True while an incremental page fetch is appending to the grid.
    public private(set) var isLoadingMore = false

    /// True when the last page came back full — more rows may exist.
    public private(set) var hasMore = false

    private let api: APIClient
    private let location: any LocationProviding
    private let pageSize: Int
    private var loadedItems: [ListingDTO] = []
    private var viewingCenter: UserCoordinate?
    /// Monotonic fetch token. Each (re)fetch bumps it; responses that
    /// come back under an older token are discarded so a chip tap or
    /// search submitted mid-flight can never be clobbered by a stale
    /// response — and is never silently dropped.
    private var fetchGeneration = 0
    private var firstPageInFlight = false
    /// Goes up with every first page and every next one taken over: the grid's end asks for more anew after each, also
    /// where it never left the screen (a big screen holds a whole page at once).
    private(set) var pagesTaken = 0

    /// Radius widening steps for the empty-state hint pill.
    private static let radiusSteps: [Double] = [2, 5, 10, 25]

    init(
        api: APIClient = .shared,
        location: any LocationProviding = DeviceLocationProvider.shared,
        radiusMiles: Double = 2,
        pageSize: Int = 30,
        opensOn saved: ItemSearch? = nil
    ) {
        self.api = api
        self.location = location
        self.radiusMiles = saved?.filters.radiusMiles ?? radiusMiles
        self.pageSize = pageSize
        savedSearches = SavedItemSearches(api: api)
        guard let saved else { return }
        searchText = saved.words
        searchedWords = saved.words
        let filters = saved.filters
        activeCategory = filters.isFree == true
            ? .free
            : MarketplaceCategory.allCases.first { $0.layerParam != nil && $0.layerParam == filters.layer } ?? .all
        extras = ItemSearch.withoutDistance(filters)
        extras.isFree = nil
        if filters.layer == activeCategory.layerParam { extras.layer = nil }
    }

    /// What the grid is looking for, to save it; nil while that is everything.
    var search: ItemSearch? {
        var filters = extras
        filters.layer = activeCategory.layerParam ?? extras.layer
        filters.isFree = activeCategory == .free ? true : nil
        guard !searchedWords.isEmpty || filters != ItemSearchFilters() else { return nil }
        return ItemSearch(words: searchedWords, filters: filters)
    }

    /// The chip of what only a saved search is narrowed by was taken off.
    func clearExtras() async {
        extras = ItemSearchFilters()
        await submitSearch()
    }

    public func load() async {
        if case .loaded = state { return }
        await fetch()
    }

    /// Pull-to-refresh — keeps the current grid visible while the
    /// fresh page loads.
    public func refresh() async {
        await fetch()
    }

    /// Called when the screen re-appears (e.g. popping back from the
    /// Snap & Sell wizard or a listing detail) so a just-posted listing
    /// shows up without a manual pull-to-refresh.
    public func refreshOnReturn() async {
        guard hasLoadedOnce else { return }
        await fetch()
    }

    public func selectCategory(_ category: MarketplaceCategory) async {
        guard category != activeCategory else { return }
        activeCategory = category
        searchedWords = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        // The data set changes entirely — show the skeleton instead of
        // the previous category's stale cards.
        state = .loading
        await fetch()
    }

    public func submitSearch() async {
        searchedWords = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        state = .loading
        await fetch()
    }

    /// True while a wider radius step remains (2 → 5 → 10 → 25 mi).
    public var canWidenRadius: Bool {
        Self.radiusSteps.contains { $0 > radiusMiles }
    }

    /// Empty-state hint pill: widen to the next radius step and refetch.
    public func widenRadius() async {
        guard let next = Self.radiusSteps.first(where: { $0 > radiusMiles }) else { return }
        radiusMiles = next
        state = .loading
        await fetch()
    }

    /// Incremental page fetch, triggered when the grid scrolls near
    /// its end.
    public func loadMoreIfNeeded(currentId: String) async {
        guard hasMore, !isLoadingMore, !firstPageInFlight,
              case .loaded = state,
              loadedItems.suffix(4).contains(where: { $0.id == currentId })
        else { return }
        await fetchNextPage()
    }

    // MARK: - Fetch

    private func fetch() async {
        fetchGeneration += 1
        let generation = fetchGeneration
        firstPageInFlight = true
        isLoadingMore = false
        defer {
            if generation == fetchGeneration { firstPageInFlight = false }
        }
        if case .loaded = state {} else { state = .loading }
        do {
            let area = try await resolveArea()
            guard generation == fetchGeneration else { return }
            self.area = area
            guard let area else {
                hasMore = false
                hasLoadedOnce = true
                state = .error(message: "Choose an area or turn on location to browse nearby listings.")
                return
            }
            let center = UserCoordinate(latitude: area.latitude, longitude: area.longitude, accuracyMeters: 0)
            let response: ListingsNearbyResponse = try await api.request(
                nearbyEndpoint(center: center, offset: 0)
            )
            guard generation == fetchGeneration else { return }
            hasLoadedOnce = true
            // Coordinates and rows belong to the same accepted first page.
            viewingCenter = center
            loadedItems = response.listings
            pagesTaken += 1
            hasMore = response.pagination?.hasMore ?? false
            if response.listings.isEmpty {
                state = .empty(MarketplaceEmpty(radiusMiles: radiusMiles, words: searchedWords.isEmpty ? nil : searchedWords))
            } else {
                state = .loaded(response.listings.map { Self.project($0, activeCategory: activeCategory) })
            }
        } catch {
            guard generation == fetchGeneration else { return }
            hasLoadedOnce = true
            hasMore = false
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load marketplace."
            state = .error(message: message)
        }
    }

    private func fetchNextPage() async {
        let generation = fetchGeneration
        guard !firstPageInFlight, let center = viewingCenter else { return }
        isLoadingMore = true
        defer {
            if generation == fetchGeneration { isLoadingMore = false }
        }
        do {
            let response: ListingsNearbyResponse = try await api.request(
                nearbyEndpoint(center: center, offset: loadedItems.count)
            )
            // A filter/search change mid-scroll invalidates this page.
            guard generation == fetchGeneration else { return }
            // Drop dupes — offset paging can overlap when new rows land
            // between pages.
            let knownIds = Set(loadedItems.map(\.id))
            let fresh = response.listings.filter { !knownIds.contains($0.id) }
            loadedItems.append(contentsOf: fresh)
            // A page with nothing new ends the list: the next one would start at the same place.
            if !fresh.isEmpty { pagesTaken += 1 }
            hasMore = (response.pagination?.hasMore ?? false) && !fresh.isEmpty
            state = .loaded(loadedItems.map { Self.project($0, activeCategory: activeCategory) })
        } catch {
            // Non-blocking: keep the grid, allow a later retrigger.
            guard generation == fetchGeneration else { return }
            hasMore = false
        }
    }

    private func resolveArea() async throws -> SearchArea? {
        // A failed selected-area read is not evidence that no area was saved.
        let payload: SetViewingLocationResponse = try await api.request(ViewingLocationEndpoints.resolve())
        if let selected = payload.viewingLocation {
            let town = [selected.city, selected.state].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: ", ")
            let name = town.isEmpty ? selected.label : town
            return SearchArea(latitude: selected.latitude, longitude: selected.longitude, name: name.isEmpty ? nil : name)
        }
        var here = location.cachedCoordinate()
        if here == nil { here = await location.requestCurrent(timeoutSeconds: 4) }
        return here.map { SearchArea(latitude: $0.latitude, longitude: $0.longitude, name: nil) }
    }

    private func nearbyEndpoint(center: UserCoordinate, offset: Int) -> Endpoint {
        ListingsEndpoints.nearby(
            latitude: center.latitude,
            longitude: center.longitude,
            radiusMiles: radiusMiles,
            category: extras.category,
            layer: activeCategory.layerParam ?? extras.layer,
            isFree: activeCategory == .free ? true : nil,
            minPrice: extras.minPrice,
            maxPrice: extras.maxPrice,
            isWanted: extras.isWanted,
            search: searchedWords.isEmpty ? nil : searchedWords,
            sort: "newest",
            limit: pageSize,
            offset: offset
        )
    }

    // MARK: - Projection

    private static func project(_ row: ListingDTO, activeCategory: MarketplaceCategory) -> MarketplaceCardContent {
        let imageUrl = (row.firstImage ?? row.mediaUrls?.first).flatMap(URL.init(string:))
        let gradient = ListingGradient.from(id: row.id)
        let icon = placeholderIcon(category: row.category, layer: row.layer)
        let isFree = row.isFree == true && !row.isLookedFor
        let price = row.isLookedFor ? WantedWords.card(row.budget)
            : priceLabel(price: row.price, isFree: isFree, layer: row.layer, listingType: row.listingType)
        let distance = distanceLabel(meters: row.distanceMeters)
        let age = ageLabel(timestamp: row.createdAt)
        let meta = [distance, age].compactMap { $0 }.joined(separator: " · ")
        let badge = conditionBadge(condition: row.condition, layer: row.layer, isFree: isFree)
        var card = MarketplaceCardContent(
            id: row.id,
            title: row.title ?? "Listing",
            imageUrl: imageUrl,
            placeholderGradient: gradient,
            placeholderIcon: icon,
            price: price,
            isFree: isFree,
            metaLine: meta,
            conditionBadge: badge,
            category: activeCategory
        )
        card.priceSpoken = row.isLookedFor ? WantedWords.spoken(row.budget) : nil
        return card
    }

    static func priceLabel(price: Double?, isFree: Bool, layer: String?, listingType: String?) -> String {
        if isFree { return "Free" }
        guard let price else { return "—" }
        let base = if price.truncatingRemainder(dividingBy: 1) == 0 {
            "$\(Int(price))"
        } else {
            String(format: "$%.2f", price)
        }
        if layer == "rentals" || listingType == "rent_sublet" || listingType == "vehicle_rent" {
            return "\(base) / wk"
        }
        return base
    }

    private static func distanceLabel(meters: Double?) -> String? {
        guard let meters else { return nil }
        let miles = meters / 1609.344
        if miles < 0.1 { return "< 0.1mi" }
        if miles < 10 { return String(format: "%.1fmi", miles) }
        return "\(Int(miles))mi"
    }

    private static func ageLabel(timestamp: String?) -> String? {
        guard let timestamp else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
        guard let date else { return nil }
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "now" }
        if interval < 3600 { return "\(Int(interval / 60))m" }
        if interval < 86400 { return "\(Int(interval / 3600))h" }
        if interval < 604_800 { return "\(Int(interval / 86400))d" }
        return "\(Int(interval / 604_800))w"
    }

    static func conditionBadge(condition: String?, layer: String?, isFree: Bool) -> String? {
        if layer == "rentals" || isFree { return nil }
        guard let condition, !condition.isEmpty else { return nil }
        switch condition {
        case "new": return "New"
        case "like_new": return "Like new"
        case "good": return "Good"
        case "fair": return "Fair"
        case "for_parts": return "For parts"
        default: return condition.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    static func placeholderIcon(category: String?, layer: String?) -> PantopusIcon {
        if layer == "vehicles" { return .car }
        if layer == "rentals" { return .keyRound }
        switch category ?? "" {
        case "furniture": return .home
        case "electronics": return .smartphone
        case "clothing": return .shirt
        case "kids_baby": return .heart
        case "tools": return .wrench
        case "home_garden": return .sun
        case "sports_outdoors": return .star
        case "vehicles": return .car
        case "books_media": return .bookmark
        case "appliances": return .tv
        case "food_baked_goods": return .heart
        case "plants_garden": return .flower
        case "pet_supplies": return .pawPrint
        case "arts_crafts": return .palette
        case "tickets_events": return .calendar
        case "free_stuff": return .archive
        default: return .shoppingBag
        }
    }
}
