//
//  BusinessMapListModel.swift
//  Pantopus
//
//  The business map's list (build contract §7), in the sheet over the map: what the map's box holds, nearest first,
//  or, after a search, what matches a name or a kind there. It reads `GET /api/businesses/search?listings=1` with the
//  box: the Pantopus businesses come first (`results`), then the listings, a page at a time. Without a search it
//  follows the map at each rest; with one, it stays on the area searched until "Search this area".
//

import CoreLocation
import Foundation
import Observation

@Observable
@MainActor
final class BusinessMapListModel {
    /// What is typed in the search box.
    var text = ""
    /// The name the box says of a suggestion picked, while its card is up.
    var pickedName: String?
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
    /// True when the last search widened outside the panned box via FTS5 around center.
    private(set) var expandedSearch = false
    /// Where the closest of a widened search's matches is.
    private(set) var expandedNear: BusinessMapNear?
    /// Incremented each time a search response lands with `expandedSearch == true`, so the map can fly to results once.
    private(set) var expandedNonce = 0
    /// Where the map's own flight to a widened search's closest match came to rest: the person's moves count from here.
    private var widenedBox: ReinventedMapBox?
    /// "Items nearby" (Wave D): a search finds what people sell, not who they are.
    private(set) var findsItems = false
    private(set) var items: [BusinessItemSearchResponse.Item] = []
    private(set) var itemsTotal = 0

    /// The words a door opened the map with, while it shows half the country and has nowhere to go: they wait in the box
    /// and are searched on the first town it comes to, as on web.
    private var waitsForTown: String?

    /// A search made before the map had an area to search: it goes out with the map's first one.
    @ObservationIgnored private var waitsForArea = false
    /// Where the map is on its way to: the waiting search goes out once it rests there, not on the way.
    @ObservationIgnored private var arrival: ReinventedMapBox?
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

    /// The words waiting for a town, while the box still says them.
    var waitingWords: String? {
        waitsForTown == text ? waitsForTown : nil
    }

    /// Nothing at all in the list.
    var isEmpty: Bool {
        findsItems && isSearching ? items.isEmpty : results.isEmpty && listings.isEmpty
    }

    /// What of its catalog made a business match the search.
    func matched(_ businessId: String) -> [MatchedCatalogItemDTO] {
        guard isSearching else { return [] }
        return results.first { $0.businessUserId == businessId }?.matchedItems ?? []
    }

    /// The "Items nearby" chip: what is searched is looked for among the items, or among the businesses again.
    func setFindsItems(_ on: Bool, in box: ReinventedMapBox?) {
        guard on != findsItems else { return }
        findsItems = on
        guard isSearching else { return }
        search(in: box ?? self.box)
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
        searched = words.isEmpty ? nil : words
        waitsForTown = nil
        // What was listed before isn't this search's answer, even while it is being asked.
        forget()
        guard let box = box ?? self.box else {
            loading = true
            waitsForArea = true
            return
        }
        read(box: box, page: 1)
    }

    /// What is typed, looked for where the map is going, once it is there.
    func search(onArrivalAt area: ReinventedMapBox) {
        searched = text
        forget()
        loading = true
        waitsForArea = true
        arrival = area
    }

    /// The way there was asked for again, now that the list's side of the window is known: that is what is waited for.
    func arrivalMoved(to area: ReinventedMapBox) {
        if waitsForArea, arrival != nil { arrival = area }
    }

    /// The flight there is over by now. One the map never made (a finger held it, its first frame came late) isn't
    /// waited for: looked for where the map stands, once that is a town.
    func stopWaiting(at box: ReinventedMapBox?) {
        guard waitsForArea, arrival != nil, let box, box.showsATown else { return }
        read(box: box, page: 1)
    }

    /// What is typed, looked for now if the map is on a town, else on the first one it comes to.
    func searchOnATown(in box: ReinventedMapBox?) {
        if let box, box.showsATown { search(in: box) } else { waitsForTown = text }
    }

    /// The map came to rest: a search that was waiting for its area goes out. `byHand`, the person moved it there.
    func mapRested(on box: ReinventedMapBox, byHand: Bool) {
        if let words = waitsForTown {
            // Something else was typed or searched meanwhile: that stands.
            if text != words || searched != nil { waitsForTown = nil } else if box.showsATown { search(in: box) }
        }
        guard waitsForArea else { return }
        // Not on what the map opens with, the country or the streets it was left on last time, nor on the way there.
        if let arrival, !(box.showsATown && (byHand || box.shows(arrival))) { return }
        read(box: box, page: 1)
    }

    /// The map moved away from the area searched: "Search this area" shows.
    func movedAway(from shown: ReinventedMapBox?) -> Bool {
        guard searched != nil, let shown, let from = widenedBox ?? box else { return false }
        return !from.isAbout(shown)
    }

    /// The map came to rest at a widened search's closest match, where it flew by itself.
    func widened(to box: ReinventedMapBox) {
        guard searched != nil, expandedSearch else { return }
        widenedBox = box
    }

    /// Said over a widened search's rows: nothing where the person looked matched, and these are the closest that do.
    var closestLine: String? {
        guard isSearching, !findsItems, expandedSearch else { return nil }
        return BusinessMapWords.closestNear(expandedNear)
    }

    /// The name of a picked suggestion was only its card's: with that card gone the box is empty again, unless something
    /// else was typed or searched since.
    func forgetPicked() {
        guard let name = pickedName else { return }
        pickedName = nil
        if searched == nil, text == name { text = "" }
    }

    /// ✕ in the box: back to everything the map holds.
    func clearSearch(in box: ReinventedMapBox?) {
        text = ""
        guard searched != nil else { return }
        searched = nil
        forget()
        if let box = box ?? self.box {
            read(box: box, page: 1)
        } else {
            loading = false
            waitsForArea = false
        }
    }

    /// The next page, as the end of the list comes into view.
    func loadMore() {
        guard hasMore, !loading, !failed, let box else { return }
        read(box: box, page: page + 1)
    }

    /// Asks again for what didn't come: the first page, or the next one under the rows the list has.
    func retry() {
        guard let box else { return }
        read(box: box, page: isEmpty ? 1 : page + 1)
    }

    /// Nothing listed: what there was answered something else.
    private func forget() {
        results = []
        listings = []
        listingsTotal = nil
        items = []
        itemsTotal = 0
        hasMore = false
        expandedSearch = false
        expandedNear = nil
        widenedBox = nil
    }

    private func read(box: ReinventedMapBox, page: Int) {
        readTask?.cancel()
        loading = true
        failed = false
        waitsForArea = false
        arrival = nil
        let query = searched
        let filters = asked(in: box)
        if findsItems, let query {
            readItems(query, box: box, page: page)
            return
        }
        let endpoint = BusinessMapEndpoints.search(
            q: query, south: box.south, west: box.west, north: box.north, east: box.east, filters: filters, page: page
        )
        readTask = Task { [weak self] in await self?.ask(endpoint, box: box, page: page) }
    }

    /// `asks`: a first page that came before all the shops there were read is asked for again, quietly, three times at
    /// most, as the map's (`BusinessMapModel`).
    private func ask(_ endpoint: Endpoint, box: ReinventedMapBox, page: Int, asks: Int = 1) async {
        do {
            let answer: BusinessMapSearchResponse = try await api.request(endpoint)
            guard !Task.isCancelled else { return }
            land(answer, box: box, page: page, again: asks > 1)
            guard page == 1, answer.listingsPending, asks < 3 else { return }
            try? await Task.sleep(for: .milliseconds(1500))
            guard !Task.isCancelled else { return }
            await ask(endpoint, box: box, page: page, asks: asks + 1)
        } catch {
            // Asked again, the list keeps what came.
            guard !Task.isCancelled, asks == 1 else { return }
            loading = false
            failed = true
            // A failed next page keeps what the list has. A failed first page leaves nothing: the rows before it were
            // for another area, search or chips. Either says so, with Try again.
            if page == 1 {
                forget()
                self.box = box
            }
        }
    }

    /// The chips, for an area. Zoomed out there is nothing to list ("Zoom in to see businesses"), and the server would go
    /// through every place of half the country: without words it is asked only for who is on Pantopus, as on web.
    private func asked(in box: ReinventedMapBox) -> BusinessMapEndpoints.Filters {
        var asked = filters
        if searched == nil, !box.showsATown { asked.onPantopus = true }
        return asked
    }

    /// What people sell around the middle of the map, as far as its corners.
    private func readItems(_ query: String, box: ReinventedMapBox, page: Int) {
        readTask = Task { [weak self, api] in
            do {
                let answer: BusinessItemSearchResponse = try await StorefrontAPI.send(
                    StorefrontEndpoints.searchItems(
                        q: query,
                        latitude: (box.south + box.north) / 2,
                        longitude: (box.west + box.east) / 2,
                        radiusMiles: box.reachMiles,
                        page: page
                    ),
                    api: api
                )
                guard !Task.isCancelled, let self else { return }
                loading = false
                self.box = box
                self.page = page
                let known = page == 1 ? [] : Set(items.map(\.id))
                let new = answer.items.filter { !known.contains($0.id) }
                items = page == 1 ? new : items + new
                itemsTotal = answer.total
                hasMore = answer.hasMore && !new.isEmpty
            } catch {
                guard !Task.isCancelled, let self else { return }
                loading = false
                failed = true
                if page == 1 {
                    forget()
                    self.box = box
                }
            }
        }
    }

    /// `again`: the same first page, asked for once more. When the answer before it was widened too, the map has flown to the
    /// closest match already.
    private func land(_ answer: BusinessMapSearchResponse, box: ReinventedMapBox, page: Int, again: Bool) {
        loading = false
        failed = false
        self.box = box
        self.page = page
        let found = answer.listings
        if page == 1 {
            let flown = again && expandedSearch
            results = answer.results
            listings = found
            expandedSearch = answer.expandedSearch
            expandedNear = answer.expandedSearch ? answer.expandedNear : nil
            if !again || !answer.expandedSearch { widenedBox = nil }
            if answer.expandedSearch, !flown { expandedNonce += 1 }
        } else {
            let known = Set(results.map(\.id))
            results += answer.results.filter { !known.contains($0.id) }
            let knownListings = Set(listings.map(\.id))
            listings += found.filter { !knownListings.contains($0.id) }
        }
        // The chips apply on the server (contract §7): Open now keeps the listings known to be open, On Pantopus and
        // Verified leave none. In a box too dense to read whole the total is a lower bound.
        listingsTotal = answer.listingsTotal
        // Never another page after one that added nothing, so the list's last row can't wait forever.
        let added = page == 1 || !answer.results.isEmpty || !found.isEmpty
        hasMore = added && (answer.listingsHasMore || (searched != nil && answer.hasMoreResults))
    }

    /// A search's results as pins: its listings with a point, and its Pantopus businesses the map knows the place of.
    func pins(markers: [BusinessMapMarker]) -> [BusinessMapItem]? {
        guard searched != nil else { return nil }
        let ids = Set(findsItems ? items.map(\.business.id) : results.map(\.businessUserId))
        let businesses = markers.filter { ids.contains($0.businessUserId) }.map(BusinessMapItem.business)
        return businesses + listings.compactMap(BusinessMapListing.init).map(BusinessMapItem.listing)
    }
}

private extension ReinventedMapBox {
    /// A town and what is around it, rather than a state or the country.
    var showsATown: Bool {
        north - south <= 1 && (0...1).contains(east - west)
    }

    /// From the middle to a corner, in miles.
    var reachMiles: Double {
        let up = (north - south) / 2 * 69
        let across = (east - west) / 2 * 69 * cos((south + north) / 2 * .pi / 180)
        return (up * up + across * across).squareRoot()
    }
}

extension ReinventedMapBox {
    /// The map came to rest on `asked`. MapKit widens what it is asked for to the screen's shape: the same middle, one side
    /// as long as asked, the other longer.
    func shows(_ asked: ReinventedMapBox) -> Bool {
        let height = asked.north - asked.south, width = asked.east - asked.west
        guard height > 0, width > 0 else { return false }
        let zoom = min((north - south) / height, (east - west) / width)
        return (0.8...1.3).contains(zoom)
            && abs(north + south - asked.north - asked.south) < (north - south) / 10
            && abs(east + west - asked.east - asked.west) < (east - west) / 10
    }
}
