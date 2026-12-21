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
struct BusinessMapSearchedAddress: Equatable, Sendable {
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
struct BusinessMapRecentSearch: Codable, Equatable, Hashable, Identifiable, Sendable {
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

    @ObservationIgnored private var remoteItems: [BusinessSuggestion] = []
    @ObservationIgnored private var localCompletions: [MKLocalSearchCompletion] = []
    @ObservationIgnored private var activeQuery = ""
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
                guard !Task.isCancelled, self.activeQuery == trimmed else { return }
                self.remoteItems = answer.suggestions
                self.loading = false
                self.rebuild()
            } catch {
                guard !Task.isCancelled, self.activeQuery == trimmed else { return }
                self.loading = false
                self.rebuild()
            }
        }
    }

    func close() {
        isOpen = false
    }

    func resolve(_ completion: MKLocalSearchCompletion) async -> CLLocationCoordinate2D? {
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
            if self.activeQuery.count >= 2 { self.rebuild() }
        }
    }

    nonisolated func completer(_: MKLocalSearchCompleter, didFailWithError _: any Error) {}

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
                isAddress: startsWithDigit,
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
