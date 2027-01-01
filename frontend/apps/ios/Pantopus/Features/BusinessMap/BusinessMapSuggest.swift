//
//  BusinessMapSuggest.swift
//  Pantopus
//
//  Live Google-Maps-style autocomplete for the Business Map: merges backend `GET /api/businesses/suggest`
//  (Pantopus businesses, Overture/AllThePlaces/OSM catalog via FTS5, and categories) with free on-device
//  Apple MapKit `MKLocalSearchCompleter` (street addresses, cities, and ZIPs). Also remembers up to 5
//  per-account recent searches/locations in UserDefaults (cleared on sign-out).
//

import MapKit
import Observation
import SwiftUI

/// A street address or area chosen from autocomplete to locate the Business Map.
struct BusinessMapSearchedAddress: Equatable {
    let label: String
    let shortLabel: String
    let latitude: Double
    let longitude: Double
    /// True for a street address (drops a temporary pin and zooms tighter); false for a city/ZIP.
    let isAddress: Bool

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

/// Persisted recent search or located place on this device (per account).
struct BusinessMapRecentSearch: Codable, Equatable, Hashable, Identifiable {
    let id: String
    let label: String
    let kind: String // "query" | "address" | "place"
    let latitude: Double?
    let longitude: Double?
}

/// One row in the autocomplete overlay (either a backend business/listing/category or an on-device MapKit place/address).
enum BusinessMapSuggestItem: Identifiable, Equatable {
    struct LocalPlace: Equatable {
        let id: String
        let title: String
        let subtitle: String
        let isAddress: Bool
        let completion: MKLocalSearchCompletion

        static func == (lhs: Self, rhs: Self) -> Bool {
            lhs.id == rhs.id && lhs.title == rhs.title && lhs.subtitle == rhs.subtitle
        }
    }

    case remote(BusinessSuggestion)
    case localPlace(LocalPlace)

    var id: String {
        switch self {
        case let .remote(s): s.id
        case let .localPlace(p): p.id
        }
    }

    var title: String {
        switch self {
        case let .remote(s): s.title
        case let .localPlace(p): p.title
        }
    }

    var subtitle: String? {
        switch self {
        case let .remote(s): s.subtitle
        case let .localPlace(p): p.subtitle.isEmpty ? nil : p.subtitle
        }
    }
}

@Observable
@MainActor
final class BusinessMapSuggestModel: NSObject, MKLocalSearchCompleterDelegate {
    var isOpen = false
    private(set) var items: [BusinessMapSuggestItem] = []
    private(set) var recents: [BusinessMapRecentSearch] = []
    private(set) var loading = false
    /// Where the place just tapped is couldn't be looked up: the list says so and stays, to tap it again.
    private(set) var notFound = false

    @ObservationIgnored private var remoteItems: [BusinessSuggestion] = []
    @ObservationIgnored private var localCompletions: [MKLocalSearchCompletion] = []
    @ObservationIgnored private var activeQuery = ""
    /// The words `localCompletions` are for: they come a moment after they are typed.
    @ObservationIgnored private var answered = ""
    /// Goes up with every look-up of a place, and when the person goes on without its answer.
    @ObservationIgnored private var finds = 0
    @ObservationIgnored private var fetchTask: Task<Void, Never>?
    @ObservationIgnored private let completer = MKLocalSearchCompleter()
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let accountId: String?

    private static let recentKeyPrefix = "pantopus.businessMap.recents"
    private static let maxRecents = 5

    override convenience init() {
        let acct: String? = if case let .signedIn(user) = AuthManager.shared.state { user.id } else { nil }
        self.init(api: .shared, defaults: .standard, accountId: acct)
    }

    init(api: APIClient, defaults: UserDefaults, accountId: String?) {
        self.api = api
        self.defaults = defaults
        self.accountId = accountId
        super.init()
        completer.resultTypes = [.address, .pointOfInterest]
        completer.delegate = self
        recents = Self.loadRecents(defaults: defaults, accountId: accountId)
    }

    static func signedOut(defaults: UserDefaults = .standard) {
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(recentKeyPrefix) {
            defaults.removeObject(forKey: key)
        }
    }

    /// Update live suggestions for typed text (180 ms debounced backend request + immediate on-device MapKit completer).
    func update(
        query raw: String,
        region: MKCoordinateRegion?,
        box: ReinventedMapBox?,
        origin: CLLocationCoordinate2D?,
        filters: BusinessMapEndpoints.Filters
    ) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed != activeQuery { forgetFind() }
        activeQuery = trimmed
        fetchTask?.cancel()

        guard trimmed.count >= 2 else {
            loading = false
            remoteItems = []
            localCompletions = []
            completer.queryFragment = ""
            items = []
            return
        }

        if let region { completer.region = region }
        completer.queryFragment = trimmed
        loading = true

        let centerLat = region?.center.latitude ?? origin?.latitude
        let centerLng = region?.center.longitude ?? origin?.longitude
        fetchTask = Task { [weak self, api] in
            try? await Task.sleep(for: .milliseconds(180))
            guard !Task.isCancelled, let self else { return }
            let endpoint = BusinessMapEndpoints.suggest(
                q: trimmed,
                lat: centerLat,
                lng: centerLng,
                south: box?.south,
                west: box?.west,
                north: box?.north,
                east: box?.east,
                filters: filters,
                includeAddresses: false,
                limit: 10
            )
            do {
                let answer: BusinessSuggestResponse = try await api.request(endpoint)
                guard !Task.isCancelled, activeQuery == trimmed else { return }
                remoteItems = answer.suggestions
                loading = false
                rebuild()
            } catch {
                guard !Task.isCancelled, activeQuery == trimmed else { return }
                // The last words' places aren't these words'.
                remoteItems = []
                loading = false
                rebuild()
            }
        }
    }

    func close() {
        isOpen = false
        notFound = false
    }

    /// The person went on: a place still being looked up isn't gone to.
    func forgetFind() {
        finds += 1
        notFound = false
    }

    /// The place the words name, once the phone has looked them up; nil for any other words.
    func place(named words: String) async -> BusinessMapSuggestItem.LocalPlace? {
        let typed = TypedPlace(words)
        let until = ContinuousClock.now + .seconds(typed.isAddressOrZip ? 3 : 1)
        // Waits at least once: Return puts the keyboard away, which closes the list, and what is said here comes after.
        try? await Task.sleep(for: .milliseconds(50))
        while answered != words, activeQuery == words, ContinuousClock.now < until {
            try? await Task.sleep(for: .milliseconds(50))
        }
        guard activeQuery == words else { return nil }
        for case let .localPlace(place) in Self.addressAndPlaceItems(from: localCompletions, maxCount: 10)
            where typed.isNamed(title: place.title, subtitle: place.subtitle) {
            return place
        }
        return nil
    }

    /// An address or a ZIP code the phone doesn't know: said in the list, never as "no businesses".
    func saysNotFound() {
        notFound = true
        isOpen = true
    }

    /// Where a place tapped is; nil when it couldn't be looked up (`notFound`), or the person has gone on meanwhile.
    func find(_ place: BusinessMapSuggestItem.LocalPlace) async -> CLLocationCoordinate2D? {
        forgetFind()
        let mine = finds
        let found = await resolve(place.completion)
        guard mine == finds else { return nil }
        if found == nil { saysNotFound() }
        return found
    }

    private func resolve(_ completion: MKLocalSearchCompletion) async -> CLLocationCoordinate2D? {
        let request = MKLocalSearch.Request(completion: completion)
        let response = try? await MKLocalSearch(request: request).start()
        return response?.mapItems.first?.placemark.coordinate
    }

    func recordRecent(label: String, kind: String, coordinate: CLLocationCoordinate2D? = nil) {
        let clean = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let entry = BusinessMapRecentSearch(
            id: "\(kind):\(clean.lowercased())",
            label: clean,
            kind: kind,
            latitude: coordinate?.latitude,
            longitude: coordinate?.longitude
        )
        var next = recents.filter { $0.label.caseInsensitiveCompare(clean) != .orderedSame }
        next.insert(entry, at: 0)
        if next.count > Self.maxRecents { next = Array(next.prefix(Self.maxRecents)) }
        recents = next
        Self.saveRecents(next, defaults: defaults, accountId: accountId)
    }

    func clearRecents() {
        recents = []
        if let key = Self.storageKey(accountId: accountId) {
            defaults.removeObject(forKey: key)
        }
    }

    // MARK: - MKLocalSearchCompleterDelegate

    nonisolated func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        let updated = completer.results
        MainActor.assumeIsolated {
            self.localCompletions = updated
            self.answered = completer.queryFragment
            if self.activeQuery.count >= 2 { self.rebuild() }
        }
    }

    nonisolated func completer(_ completer: MKLocalSearchCompleter, didFailWithError _: any Error) {
        // Nothing for these words, or no connection: the last words' places aren't theirs.
        MainActor.assumeIsolated {
            self.localCompletions = []
            self.answered = completer.queryFragment
            if self.activeQuery.count >= 2 { self.rebuild() }
        }
    }

    // MARK: - Merge & Ranking

    private func rebuild() {
        let q = activeQuery
        guard q.count >= 2 else {
            items = []
            return
        }
        let addressFirst = Self.looksLikeAddressOrZip(q)
        let places = Self.addressAndPlaceItems(from: localCompletions, maxCount: addressFirst ? 5 : 3)
        let remotes = remoteItems.map(BusinessMapSuggestItem.remote)
        if addressFirst {
            items = Array((places + remotes).prefix(10))
        } else {
            let reserve = min(places.count, remotes.count >= 6 ? 2 : 3)
            let remoteSlots = max(1, 10 - reserve)
            items = Array(remotes.prefix(remoteSlots)) + Array(places.prefix(reserve))
        }
    }

    private static func looksLikeAddressOrZip(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.count == 5, trimmed.allSatisfy(\.isNumber) { return true }
        guard let first = trimmed.first, first.isNumber, trimmed.contains(" ") else { return false }
        return true
    }

    private static func addressAndPlaceItems(from completions: [MKLocalSearchCompletion], maxCount: Int) -> [BusinessMapSuggestItem] {
        var seen = Set<String>()
        var out: [BusinessMapSuggestItem] = []
        for comp in completions {
            let title = comp.title.trimmingCharacters(in: .whitespaces)
            let subtitle = comp.subtitle.trimmingCharacters(in: .whitespaces)
            guard !title.isEmpty, subtitle != "Search Nearby" else { continue }
            let startsWithDigit = title.first?.isNumber == true
            // Keep street addresses (starts with house number) and geographic areas (town/ZIP, empty or region subtitle).
            let looksLikeArea = !startsWithDigit && (subtitle.isEmpty || subtitle.contains(",") || subtitle.count <= 28)
            guard startsWithDigit || looksLikeArea else { continue }
            let key = "\(title.lowercased())|\(subtitle.lowercased())"
            guard seen.insert(key).inserted else { continue }
            out.append(.localPlace(BusinessMapSuggestItem.LocalPlace(
                id: "local:\(key)",
                title: title,
                subtitle: subtitle,
                // A ZIP code is an area, shown at a town's size.
                isAddress: startsWithDigit && !TypedPlace.isZip(title),
                completion: comp
            )))
            if out.count >= maxCount { break }
        }
        return out
    }

    private static func storageKey(accountId: String?) -> String? {
        guard let accountId, !accountId.isEmpty else { return nil }
        return "\(recentKeyPrefix).\(accountId)"
    }

    private static func loadRecents(defaults: UserDefaults, accountId: String?) -> [BusinessMapRecentSearch] {
        guard let key = storageKey(accountId: accountId),
              let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode([BusinessMapRecentSearch].self, from: data) else { return [] }
        return Array(decoded.prefix(maxRecents))
    }

    private static func saveRecents(_ list: [BusinessMapRecentSearch], defaults: UserDefaults, accountId: String?) {
        guard let key = storageKey(accountId: accountId),
              let data = try? JSONEncoder().encode(list) else { return }
        defaults.set(data, forKey: key)
    }
}
