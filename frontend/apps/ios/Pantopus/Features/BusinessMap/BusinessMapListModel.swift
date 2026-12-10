//
//  BusinessMapListModel.swift
//  Pantopus
//
//  The business map's list (build contract §7), in the sheet over the map: what the map's box holds, nearest first,
//  or, after a search, what matches a name or a kind there. It reads `GET /api/businesses/search?listings=1` with the
//  box: the Pantopus businesses come first (`results`), then the listings, a page at a time. Without a search it
//  follows the map at each rest; with one, it stays on the area searched until "Search this area".
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessMapListModel {
    /// What is typed in the search box.
    var text = ""
    /// The search the list and the map show (nil: everything the map holds).
    private(set) var searched: String?
    /// The area the list holds, as it was read.
    private(set) var box: ReinventedMapBox?

    private(set) var results: [BusinessDiscoverySearchResponse.Item] = []
    private(set) var listings: [BusinessMapSearchListing] = []
    private(set) var listingsTotal: Int?
    private(set) var hasMore = false
    private(set) var loading = false
    private(set) var failed = false

    @ObservationIgnored private var page = 1
    @ObservationIgnored private var filters = BusinessMapEndpoints.Filters()
    @ObservationIgnored private var readTask: Task<Void, Never>?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    var isSearching: Bool {
        searched != nil
    }

    /// Nothing at all in the list.
    var isEmpty: Bool {
        results.isEmpty && listings.isEmpty
    }

    /// The map rested on another area: without a search the list follows it; with one, "Search this area" shows.
    func follow(_ box: ReinventedMapBox, filters: BusinessMapEndpoints.Filters) {
        self.filters = filters
        guard searched == nil else { return }
        guard self.box.map({ !$0.isAbout(box) }) ?? true || failed else { return }
        read(box: box, page: 1)
    }

    /// The chips changed: the list reads again for the same area (and search).
    func apply(filters: BusinessMapEndpoints.Filters, in box: ReinventedMapBox?) {
        guard filters != self.filters else { return }
        self.filters = filters
        guard let box = box ?? self.box else { return }
        read(box: box, page: 1)
    }

    /// The search box's return: a name or a kind, in the part of the map on screen.
    func search(in box: ReinventedMapBox?) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let box = box ?? self.box else { return }
        searched = words.isEmpty ? nil : words
        read(box: box, page: 1)
    }

    /// The map moved away from the area searched: "Search this area" shows.
    func movedAway(from shown: ReinventedMapBox?) -> Bool {
        guard searched != nil, let shown, let box else { return false }
        return !box.isAbout(shown)
    }

    /// ✕ in the box: back to everything the map holds.
    func clearSearch(in box: ReinventedMapBox?) {
        text = ""
        guard searched != nil else { return }
        searched = nil
        if let box = box ?? self.box { read(box: box, page: 1) }
    }

    /// The next page, as the end of the list comes into view.
    func loadMore() {
        guard hasMore, !loading, let box else { return }
        read(box: box, page: page + 1)
    }

    func retry() {
        guard let box else { return }
        read(box: box, page: 1)
    }

    private func read(box: ReinventedMapBox, page: Int) {
        readTask?.cancel()
        loading = true
        let query = searched
        let filters = filters
        readTask = Task { [weak self, api] in
            let endpoint = BusinessMapEndpoints.search(
                q: query, south: box.south, west: box.west, north: box.north, east: box.east, filters: filters, page: page
            )
            do {
                let answer: BusinessMapSearchResponse = try await api.request(endpoint)
                guard !Task.isCancelled, let self else { return }
                self.land(answer, box: box, page: page)
            } catch {
                guard !Task.isCancelled, let self else { return }
                self.loading = false
                // A failed next page keeps what the list has; a failed first page says so, with Try again.
                if page == 1 {
                    self.failed = true
                    self.box = box
                }
            }
        }
    }

    private func land(_ answer: BusinessMapSearchResponse, box: ReinventedMapBox, page: Int) {
        loading = false
        failed = false
        self.box = box
        self.page = page
        let found = Self.held(answer.listings, by: filters)
        if page == 1 {
            results = answer.results
            listings = found
        } else {
            let known = Set(results.map(\.id))
            results += answer.results.filter { !known.contains($0.id) }
            let knownListings = Set(listings.map(\.id))
            listings += found.filter { !knownListings.contains($0.id) }
        }
        // Held here, the server's total would count listings the list doesn't show.
        listingsTotal = found.count == answer.listings.count ? answer.listingsTotal : nil
        // Only while a next page can add something the list shows (held listings add nothing), and never after a
        // page that added nothing, so the list's last row can't wait forever.
        let listingsMore = answer.listingsHasMore && !(filters.onPantopus || filters.verified)
        let added = page == 1 || !answer.results.isEmpty || !found.isEmpty
        hasMore = added && (listingsMore || (searched != nil && answer.hasMoreResults))
    }

    /// The filter chips on the list's listings, as the web does, for a search route that doesn't apply them to the
    /// listings itself: On Pantopus and Verified hold none, Open now only those known to be open.
    private static func held(_ listings: [BusinessMapSearchListing], by filters: BusinessMapEndpoints.Filters)
        -> [BusinessMapSearchListing] {
        if filters.onPantopus || filters.verified { return [] }
        return filters.openNow ? listings.filter { $0.openNow == true } : listings
    }

    /// A search's results as pins: its listings with a point, and its Pantopus businesses the map knows the place of.
    func pins(markers: [BusinessMapMarker]) -> [BusinessMapItem]? {
        guard searched != nil else { return nil }
        let ids = Set(results.map(\.businessUserId))
        let businesses = markers.filter { ids.contains($0.businessUserId) }.map(BusinessMapItem.business)
        return businesses + listings.compactMap(BusinessMapListing.init).map(BusinessMapItem.listing)
    }
}
