//
//  OrderBookShopModel.swift
//  Pantopus
//
//  What "Order, book & shop" (`OrderBookShopView`) shows: the intent chips, the person's shortcuts, and the businesses,
//  items and nearby places that match what is typed, each from a read the app already makes.
//

import Foundation
import Observation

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

    /// The kinds of nearby place worth showing with it, as web and Android pick them: what one not on Pantopus takes
    /// isn't known, only what it is. Every kind when there are none.
    var placeKinds: [String] {
        let kinds: [BusinessMapGroup] = switch self {
        case .order: [.foodDrink, .coffee, .groceries, .shops]
        case .book: [.beauty, .fitness, .pets, .kids]
        case .quote: [.homeServices]
        case .openNow: []
        }
        return kinds.map(\.rawValue)
    }
}

@Observable
@MainActor
final class OrderBookShopModel {
    var query = ""
    var intent: OrderBookShopIntent?
    private(set) var businesses: [BusinessDiscoverySearchResponse.Item] = []
    /// The places not on Pantopus yet that came back.
    private(set) var places = Places()
    private(set) var items: [BusinessItemSearchResponse.Item] = []
    /// Fewer than three things near there can still be had, and the words ask for a thing.
    private var few = false
    /// What businesses sell couldn't be read, which isn't the same as none.
    private(set) var itemsUnread = false
    private(set) var loading = false
    private(set) var failed = false
    /// There is nowhere to look: no home, and this phone's location isn't shared.
    private(set) var needsPlace = false
    /// "Use my location" was allowed, but the phone couldn't say where it is.
    private(set) var noFix = false
    /// The person's earlier orders that can be ordered again, one per business (at most three).
    private(set) var orderAgain: [StorefrontOrderDTO] = []
    /// The person's punch cards with something on them.
    private(set) var punchCards: [LoyaltyCardDTO] = []
    /// The query the results are for (items need two letters).
    private(set) var searched = ""
    /// Where to look for a person with no home (the server looks around the home of one who has it).
    private(set) var here: UserCoordinate?
    private var reads = 0
    private var debounceTask: Task<Void, Never>?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    var listings: [BusinessMapSearchListing] {
        places.listings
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

    /// The businesses that fit the intent: one that takes orders, books, can be asked for a quote, or is open now.
    var shownBusinesses: [BusinessDiscoverySearchResponse.Item] {
        businesses.filter { $0.fits(intent) }
    }

    /// There are results, none of them for the intent picked.
    var noneFit: Bool {
        intent != nil && shownItems.isEmpty && shownBusinesses.isEmpty && !(items.isEmpty && businesses.isEmpty)
    }

    /// Said once over the rows when nothing near fits the words: what shows is the closest that does.
    var closestLine: String? {
        items.isEmpty && !(businesses.isEmpty && shownListings.isEmpty) ? places.closestLine : nil
    }

    /// Nothing at all to show.
    var isEmpty: Bool {
        shownItems.isEmpty && shownBusinesses.isEmpty && shownListings.isEmpty && !noneFit
    }

    /// Nothing at all to show, in words.
    var emptyWords: String {
        switch (intent == .openNow, searched.isEmpty) {
        case (true, true): "No business near you is open right now."
        case (true, false): "Nothing that matches \u{201C}\(searched)\u{201D} is open right now."
        case (false, true): "No businesses nearby yet."
        case (false, false): "Nothing matches \u{201C}\(searched)\u{201D} here yet."
        }
    }

    /// The nearest places not on Pantopus yet: what they take isn't known, so they only open. With no words typed they
    /// are of the intent's kinds; typed words say what is wanted by themselves. The first of them; "See all on the map"
    /// has the rest.
    var shownListings: [BusinessMapSearchListing] {
        let kinds = searched.isEmpty ? intent?.placeKinds ?? [] : []
        let fitting = listings.filter { place in
            if intent == .openNow { return place.openNow == true }
            return kinds.isEmpty || place.group.map(kinds.contains) == true
        }
        return Array(fitting.prefix(Self.mostListings))
    }

    /// What the map opens on from here: the words, and what the chip picked narrows it to. Nil with neither, which
    /// leaves the map where it was.
    func mapOpening(words: String) -> BusinessMapOpening? {
        let typed = words.trimmingCharacters(in: .whitespacesAndNewlines)
        var filters = BusinessMapEndpoints.Filters()
        if typed.isEmpty { filters.groups = intent?.placeKinds ?? [] }
        filters.openNow = intent == .openNow
        return typed.isEmpty && filters.isEmpty ? nil : .nearby(words: typed, filters: filters, around: here)
    }

    private static let mostListings = 20
    /// The most a search answers at once: the intent chips pick from what came back.
    private static let pageSize = 50

    /// Debounced search as the user types (250 ms); Submit bypasses debounce.
    func scheduleSearch() {
        debounceTask?.cancel()
        debounceTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, let self else { return }
            await search(cancellingDebounce: false)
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

    /// "Use my location", for a person with no home: asked for the first time; refused, the app's own alert says where
    /// to turn it on.
    func useMyLocation() async {
        let location = DeviceLocationProvider.shared
        let found = await location.requestCurrent(timeoutSeconds: 6)
        guard location.isAuthorized else {
            ReinventedLocationOff.shared.said = true
            return
        }
        guard let place = found ?? Self.lastKnownPlace() else {
            noFix = true
            return
        }
        noFix = false
        here = place
        await search()
    }

    /// Reads what matches, near the person's home: businesses, the nearest places not on Pantopus yet (while the business
    /// map is on), and items once there are two letters. What was found stays when the same words can't be read again.
    func search(cancellingDebounce: Bool = true) async {
        if cancellingDebounce { debounceTask?.cancel() }
        reads += 1
        let read = reads
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        loading = true
        failed = false
        let client = api, around = here ?? Self.homePoint()
        let withPlaces = BusinessMapFlags.shared.isOn, openNow = intent == .openNow
        // Nothing typed: the places are of the intent's kinds, a read of their own (asked for with the businesses, the
        // kinds would narrow those too).
        let kinds = withPlaces && text.isEmpty ? intent?.placeKinds ?? [] : []
        let endpoint = BusinessDiscoveryEndpoints.search(
            q: text.isEmpty ? nil : text,
            sort: text.isEmpty ? "distance" : nil,
            pageSize: Self.pageSize,
            openNow: openNow,
            lat: around?.latitude,
            lng: around?.longitude,
            listings: withPlaces && kinds.isEmpty
        )
        let placesAsked = kinds.isEmpty ? endpoint : Self.placesEndpoint(ofKinds: kinds, around: around)
        async let businessRead = Self.businesses(endpoint, api: client)
        async let itemsRead = Self.items(matching: text, around: around, api: client)
        async let placesRead = kinds.isEmpty ? nil : Self.businesses(placesAsked, api: client).places
        let (found, matched, ofKinds) = await (businessRead, itemsRead, placesRead)
        // Stopped by the next letter: that letter's search answers instead.
        guard read == reads, !Task.isCancelled else { return }
        if case .nowhere = found, around == nil {
            let place = await Self.placeWithNoHome()
            guard read == reads, !Task.isCancelled else { return }
            if let place {
                here = place
                await search(cancellingDebounce: false)
                return
            }
        }
        var nearby: Places? = Places()
        if withPlaces { nearby = kinds.isEmpty ? found.places : ofKinds }
        show(found, items: matched, places: nearby, for: text)
        // The first look at an area can come back before its places are found: they are asked for once more, and until
        // then the page is still loading, not without businesses.
        var asks = 1
        if withPlaces, listings.isEmpty, !places.areFarther, found.places != nil {
            asks += 1
            try? await Task.sleep(for: .milliseconds(600))
            guard read == reads, !Task.isCancelled else { return }
            let again = await Self.businesses(placesAsked, api: client)
            guard read == reads, !Task.isCancelled else { return }
            take(again, withBusinesses: kinds.isEmpty, unread: matched == nil)
        }
        loading = false
        guard withPlaces, nearby != nil else { return }
        completePlaces(placesAsked, withBusinesses: kinds.isEmpty, unread: matched == nil, read: read, asks: asks)
    }

    /// Some of the places there were still being read: they are asked for again, quietly, three answers at most, as the
    /// map's list is.
    private func completePlaces(_ asked: Endpoint, withBusinesses: Bool, unread: Bool, read: Int, asks: Int) {
        guard places.pending else { return }
        Task { [weak self] in
            for _ in asks..<3 {
                try? await Task.sleep(for: .milliseconds(1500))
                guard let self, read == reads, places.pending else { return }
                let again = await Self.businesses(asked, api: api)
                guard read == reads else { return }
                take(again, withBusinesses: withBusinesses, unread: unread)
            }
        }
    }

    /// The places, asked for once more; unread, the ones here stay. With them the businesses, where the question was
    /// theirs too: a first look that found nothing near can have answered with the closest.
    private func take(_ found: Found, withBusinesses: Bool, unread: Bool) {
        guard case let .answer(answer) = found else { return }
        if withBusinesses { businesses = answer.results }
        places = Places(answer)
        settle(unread: unread)
    }

    /// What was read for `text`, on the page.
    private func show(
        _ found: Found,
        items matched: ItemsFound?,
        places nearby: Places?,
        for text: String
    ) {
        let sameWords = searched == text
        searched = text
        if let matched { (items, few) = (matched.items, matched.few) } else if !sameWords { (items, few) = ([], false) }
        switch found {
        case let .answer(answer):
            businesses = answer.results
            // Unread, the ones already here stay: only those of the intent's kinds show.
            if let nearby { places = nearby }
        case .failed where sameWords:
            break
        case .nowhere, .failed:
            businesses = []
            places = Places()
        }
        needsPlace = found == .nowhere
        itemsUnread = matched == nil
        settle(unread: found == .failed || matched == nil || nearby == nil)
    }

    /// Something couldn't be read and there is nothing to show instead. Nowhere to look is no failure: the page asks for
    /// a place.
    private func settle(unread: Bool) {
        failed = unread && !needsPlace && businesses.isEmpty && items.isEmpty && shownListings.isEmpty
    }

    /// The default Home, for a person with several: left to itself the server looks around the one they have had longest.
    /// About 100 m, which is all a search nearby needs; with one Home nothing is sent.
    private static func homePoint() -> UserCoordinate? {
        guard let homes = HomesStoreReads.peekMyHomes()?.value, homes.sharedHomes.count > 1,
              let point = homes.defaultSharedHome?.location else { return nil }
        func rounded(_ value: Double) -> Double {
            (value * 1000).rounded() / 1000
        }
        return UserCoordinate(latitude: rounded(point.latitude), longitude: rounded(point.longitude), accuracyMeters: 0)
    }

    /// Where a person with no home is looking from, as Today and Pulse take it: an address they saved, else where the
    /// phone last was, else the area Today shows.
    private static func placeWithNoHome() async -> UserCoordinate? {
        if let saved = try? await HomesStoreReads.savedPlaces().value.savedPlaces.first {
            return UserCoordinate(latitude: saved.latitude, longitude: saved.longitude, accuracyMeters: 0)
        }
        return lastKnownPlace() ?? TodayAreaStore.shared.area.map {
            UserCoordinate(latitude: $0.latitude, longitude: $0.longitude, accuracyMeters: 0)
        }
    }

    /// Where the phone last was, while its location is shared; never asks.
    private static func lastKnownPlace() -> UserCoordinate? {
        DeviceLocationProvider.shared.lastKnown().map {
            UserCoordinate(latitude: $0.latitude, longitude: $0.longitude, accuracyMeters: 0)
        }
    }

    /// What the item search found, and whether that is little.
    private struct ItemsFound {
        var items: [BusinessItemSearchResponse.Item] = []
        var few = false
    }

    /// Places not on Pantopus yet.
    struct Places: Equatable {
        var listings: [BusinessMapSearchListing] = []
        /// None matched within the distance: these are farther away.
        var areFarther = false
        /// Then, what is said over them: near where the closest is.
        var closestLine: String?
        /// Some of the shops there were still being read.
        var pending = false

        init() {}

        init(_ answer: BusinessMapSearchResponse) {
            listings = answer.listings
            areFarther = answer.expandedSearch
            closestLine = answer.expandedSearch ? BusinessMapWords.closestNear(answer.expandedNear) : nil
            pending = answer.listingsPending
        }
    }

    /// What the business search came to.
    private enum Found: Equatable {
        /// The places that came with it; nil without an answer.
        var places: Places? {
            guard case let .answer(answer) = self else { return nil }
            return Places(answer)
        }

        case answer(BusinessMapSearchResponse)
        /// 400: the person has no home, and the phone's place wasn't sent.
        case nowhere
        case failed
    }

    private static func businesses(_ endpoint: Endpoint, api: APIClient) async -> Found {
        do {
            return try await .answer(api.request(endpoint))
        } catch let APIError.clientError(status, _) where status == 400 {
            return .nowhere
        } catch {
            return .failed
        }
    }

    /// The nearest places not on Pantopus yet, of these kinds.
    private static func placesEndpoint(ofKinds kinds: [String], around: UserCoordinate?) -> Endpoint {
        BusinessDiscoveryEndpoints.search(
            sort: "distance",
            pageSize: mostListings,
            lat: around?.latitude,
            lng: around?.longitude,
            listings: true,
            groups: kinds
        )
    }

    /// Items need two letters: none with fewer, or where the server has none to look through; nil when the search fails.
    private static func items(
        matching text: String,
        around: UserCoordinate?,
        api: APIClient
    ) async -> ItemsFound? {
        guard text.count >= 2 else { return ItemsFound() }
        let endpoint = StorefrontEndpoints.searchItems(
            q: text,
            latitude: around?.latitude,
            longitude: around?.longitude,
            radiusMiles: nil,
            pageSize: pageSize
        )
        do {
            let answer: BusinessItemSearchResponse = try await StorefrontAPI.send(endpoint, api: api)
            return ItemsFound(items: answer.items, few: answer.few && !answer.namesBusiness)
        } catch let failure as StorefrontFailure {
            return [400, 404].contains(failure.refusal?.status) ? ItemsFound() : nil
        } catch {
            return nil
        }
    }
}

extension OrderBookShopModel {
    /// A few shops to try and "Watch for this" follow. Not for a business looked for by its name: the lists here answer that.
    var showsFewFound: Bool {
        guard few, intent == nil else { return false }
        /// However it was typed: the keyboard's ’ is the ' a name was saved with.
        func plain(_ text: String) -> String {
            SearchWords.withOneApostrophe(text).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        }
        let asked = plain(searched)
        return !(businesses.map(\.name) + listings.map(\.name)).contains { name in
            let name = plain(name)
            return name == asked || (asked.contains(" ") && name.hasPrefix(asked))
        }
    }
}
