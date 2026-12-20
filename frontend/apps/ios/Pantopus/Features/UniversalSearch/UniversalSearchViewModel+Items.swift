//
//  UniversalSearchViewModel+Items.swift
//  Pantopus
//
//  What people sell nearby, in the main search (Phase C1): a few items beside the other results in "All", and every
//  one of them, a page at a time, under "Items". A server that doesn't search items sends none, and nothing is drawn.
//

import CoreLocation
import Foundation

/// The items a search found.
struct UniversalSearchItems: Equatable {
    var shown: [BusinessItemSearchResponse.Item] = []
    /// How many there are, shown here or not.
    var total = 0

    var isEmpty: Bool {
        shown.isEmpty
    }
}

extension UniversalSearchViewModel {
    /// The point the phone already knows; a search never asks for the location. Without one the server searches around
    /// the person's home.
    private static var here: CLLocationCoordinate2D? {
        DeviceLocationProvider.shared.isAuthorized ? DeviceLocationProvider.shared.lastKnown() : nil
    }

    /// The first few, beside everything else. They are extra: a search without them is whole.
    func fetchItems(query text: String) async -> UniversalSearchItems {
        let answer: UniversalSearchItemsResponse? = try? await api.request(
            UniversalSearchEndpoints.items(query: text, latitude: Self.here?.latitude, longitude: Self.here?.longitude)
        )
        guard let answer, !answer.items.isEmpty else { return UniversalSearchItems() }
        return UniversalSearchItems(shown: answer.items, total: max(answer.total, answer.items.count))
    }

    /// The "Items" tab: the first page, then the next ones as the list is scrolled.
    func performItemSearch(query text: String) async {
        do {
            let answer = try await itemPage(1, query: text)
            guard !Task.isCancelled else { return }
            itemPageRead = 1
            itemsHaveMore = answer.hasMore
            showItems(UniversalSearchItems(shown: answer.items, total: answer.total), for: text)
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled else { return }
            showItemsFailed(failure.message(or: "Couldn't search right now."))
        } catch {}
    }

    func loadMoreItems() async {
        guard itemsHaveMore else { return }
        // Asked once for each page; a page that didn't come is asked for again by the next scroll.
        itemsHaveMore = false
        let text = trimmedQuery
        guard let answer = try? await itemPage(itemPageRead + 1, query: text) else {
            if text == trimmedQuery { itemsHaveMore = true }
            return
        }
        guard text == trimmedQuery, activeTab == .items else { return }
        itemPageRead += 1
        itemsHaveMore = answer.hasMore
        let known = Set(items.shown.map(\.id))
        items.shown += answer.items.filter { !known.contains($0.id) }
    }

    private func itemPage(_ page: Int, query text: String) async throws -> BusinessItemSearchResponse {
        try await StorefrontAPI.send(
            StorefrontEndpoints.searchItems(
                q: text,
                latitude: Self.here?.latitude,
                longitude: Self.here?.longitude,
                radiusMiles: nil,
                page: page
            ),
            api: api
        )
    }
}
