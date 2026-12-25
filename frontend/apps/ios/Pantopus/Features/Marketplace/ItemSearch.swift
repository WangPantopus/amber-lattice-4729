//
//  ItemSearch.swift
//  Pantopus
//
//  What the Marketplace looks for, as a search is saved with it and opened from Saved; and the searches a person saved.
//

import Foundation
import Observation

/// Words and filters.
public struct ItemSearch: Sendable, Hashable {
    public var words: String
    public var filters: ItemSearchFilters

    public init(words: String, filters: ItemSearchFilters = ItemSearchFilters()) {
        self.words = words
        self.filters = filters
    }

    /// Whether `saved` is this search: the same words however they are typed, and the same filters.
    func isSame(as saved: SavedItemSearchDTO) -> Bool {
        Self.plain(saved.query ?? "") == Self.plain(words)
            && Self.withoutDistance(saved.filters ?? ItemSearchFilters()) == Self.withoutDistance(filters)
    }

    /// “bike” · Furniture · Free
    var inWords: String {
        ((words.isEmpty ? [] : ["\u{201C}\(words)\u{201D}"]) + filters.inWords).joined(separator: " · ")
    }

    private static func plain(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
    }

    static func withoutDistance(_ filters: ItemSearchFilters) -> ItemSearchFilters {
        var plain = filters
        plain.radiusMiles = nil
        return plain
    }
}

extension ItemSearchFilters {
    /// Each filter as its chip says it.
    var inWords: [String] {
        let layerName: String? = switch layer {
        case "goods": "Goods"
        case "gigs": "Skills & Tasks"
        case "rentals": "Rentals"
        case "vehicles": "Vehicles"
        default: nil
        }
        let all = [
            category.flatMap(ListingCategory.init(rawValue:))?.label,
            layerName,
            isFree == true ? "Free" : nil,
            isWanted == true ? "Wanted" : nil,
            priceInWords
        ].compactMap(\.self)
        // The category Vehicles in the layer Vehicles is said once.
        return all.enumerated().filter { all.firstIndex(of: $0.element) == $0.offset }.map(\.element)
    }

    private var priceInWords: String? {
        switch (minPrice.flatMap { $0 > 0 ? Int($0) : nil }, maxPrice.map { Int($0) }) {
        case let (min?, max?): "$\(min)–\(max)"
        case let (min?, nil): "$\(min)+"
        case let (nil, max?): "Under $\(max)"
        case (nil, nil): nil
        }
    }
}

/// Where a search looks from: the area chosen in the app, or where the phone is (no name).
struct SearchArea: Equatable {
    let latitude: Double
    let longitude: Double
    let name: String?

    private static let mileInDegrees = 1.0 / 69

    /// More than about a mile from where `saved` was saved.
    func isElsewhere(than saved: SavedItemSearchDTO) -> Bool {
        guard let latitude = saved.latitude, let longitude = saved.longitude else { return false }
        return abs(latitude - self.latitude) > Self.mileInDegrees || abs(longitude - self.longitude) > Self.mileInDegrees
    }
}

/// The distances a search can be saved with, in miles.
enum SearchDistance {
    static let offered: [Double] = [2, 5, 10, 25, 50, 100]

    /// The next one on offer from how far the page looks.
    static func nearest(_ miles: Double) -> Double {
        offered.first { $0 >= miles } ?? 100
    }

    static func words(_ miles: Double) -> String {
        miles.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(miles))" : String(format: "%.1f", miles)
    }
}

/// The searches for items a person saved, and saving, changing and deleting the one the Marketplace shows.
@Observable
@MainActor
final class SavedItemSearches {
    private(set) var all: [SavedItemSearchDTO] = []
    private(set) var isBusy = false
    /// Why the last try didn't work, for the sheet that is still open.
    var problem: String?
    var toast: ToastMessage?
    /// The toast is of a search just saved: it has the way to Saved.
    private(set) var toastOpensSaved = false

    private let api: APIClient

    init(api: APIClient) {
        self.api = api
    }

    /// What is saved already. When it can't be read, "Save this search" stays: saving twice keeps one.
    func read() async {
        guard let answer = try? await api.request(ItemSearchEndpoints.list(), as: SavedItemSearchesResponse.self) else { return }
        all = answer.searches
    }

    /// True once it is saved.
    func save(_ search: ItemSearch, around area: SearchArea, miles: Double, tells: Bool) async -> Bool {
        let body = SaveItemSearchBody(
            query: search.words,
            filters: ItemSearch.withoutDistance(search.filters),
            latitude: area.latitude,
            longitude: area.longitude,
            radiusMiles: miles,
            notify: tells
        )
        return await change(failed: "Couldn't save this search. Try again.") {
            let answer = try await self.api.request(ItemSearchEndpoints.save(body), as: SaveItemSearchResponse.self)
            self.all = [answer.search] + self.all.filter { $0.id != answer.search.id }
            self.toastOpensSaved = true
            self.toast = ToastMessage(text: tells ? "Search saved. We'll tell you when a match is posted." : "Search saved.")
            SavedChange.tell("item_search", answer.search.id, saved: true)
        }
    }

    /// True once it is gone.
    func delete(_ id: String) async -> Bool {
        await change(failed: "Couldn't delete this search. Try again.") {
            _ = try await self.api.request(ItemSearchEndpoints.delete(id: id), as: EmptyResponse.self)
            self.all.removeAll { $0.id == id }
            self.toastOpensSaved = false
            self.toast = ToastMessage(text: "Search and its alerts deleted")
            SavedChange.tell("item_search", id, saved: false)
        }
    }

    private func change(failed: String, _ ask: () async throws -> Void) async -> Bool {
        guard !isBusy else { return false }
        isBusy = true
        problem = nil
        defer { isBusy = false }
        do {
            try await ask()
            return true
        } catch let APIError.clientError(status, message) where status == 400 {
            // What the server says about the search itself: "You can keep up to 20…".
            problem = message ?? failed
        } catch {
            problem = failed
        }
        return false
    }
}
