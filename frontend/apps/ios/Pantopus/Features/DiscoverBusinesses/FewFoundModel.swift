//
//  FewFoundModel.swift
//  Pantopus
//
//  What follows an item search that finds little: a few shops near there that may carry the thing, and "Watch for this",
//  a private 30-day watch. The same as web's `FewFound.tsx` and Android's.
//

import Foundation
import Observation

@Observable
@MainActor
final class FewFoundModel {
    /// What was looked for, and around where; nil is around the person's home.
    struct Ask: Hashable {
        let words: String
        let around: UserCoordinate?
    }

    private(set) var shops: [BusinessItemSearchResponse.Shop] = []
    private(set) var reading = false
    /// They couldn't be read, which isn't the same as none.
    private(set) var unread = false
    /// Looked, and there is none.
    private(set) var none = false
    /// The running watch for these words.
    private(set) var watch: SavedItemSearchDTO?
    /// The watches were read: until then the button waits.
    private(set) var knowsWatches = false
    /// They couldn't be: somebody may be watching already, so that is said, not "Watch for this".
    private(set) var watchesUnread = false
    private(set) var changing = false
    private(set) var problem: String?

    static let miles = 10.0
    static let days = 30
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read(_ ask: Ask) async {
        problem = nil
        async let near: Void = readShops(ask)
        async let mine: Void = readWatch(ask)
        _ = await (near, mine)
    }

    func readShops(_ ask: Ask) async {
        reading = true
        (unread, none) = (false, false)
        let endpoint = StorefrontEndpoints.searchItems(
            q: ask.words,
            latitude: ask.around?.latitude,
            longitude: ask.around?.longitude,
            radiusMiles: Self.miles,
            pageSize: 1,
            shops: true
        )
        let answer: BusinessItemSearchResponse? = try? await StorefrontAPI.send(endpoint, api: api)
        guard !Task.isCancelled else { return }
        reading = false
        shops = answer?.shops ?? []
        unread = answer == nil || answer?.shopsUnread == true
        none = answer?.shops?.isEmpty == true
    }

    func readWatch(_ ask: Ask) async {
        watchesUnread = false
        let answer = try? await api.request(StorefrontEndpoints.itemWatches(), as: SavedItemSearchesResponse.self)
        guard !Task.isCancelled else { return }
        guard let answer else {
            watchesUnread = true
            return
        }
        knowsWatches = true
        watch = answer.searches.first { Self.same($0.query, ask.words) && (Self.end(of: $0) ?? .distantPast) > .now }
    }

    func start(_ ask: Ask) async {
        var filters = ItemSearchFilters()
        filters.shops = true
        let body = SaveItemSearchBody(
            query: ask.words,
            filters: filters,
            latitude: ask.around?.latitude,
            longitude: ask.around?.longitude,
            radiusMiles: Self.miles,
            notify: true
        )
        await change(failed: "That didn\u{2019}t start. Try again.") {
            let answer = try await self.api.request(ItemSearchEndpoints.save(body), as: SaveItemSearchResponse.self)
            self.watch = answer.search
            SavedChange.tell("item_search", answer.search.id, saved: true)
        }
    }

    func stop() async {
        guard let watch else { return }
        await change(failed: "That didn\u{2019}t stop. Try again.") {
            _ = try await self.api.request(ItemSearchEndpoints.delete(id: watch.id), as: EmptyResponse.self)
            self.watch = nil
            SavedChange.tell("item_search", watch.id, saved: false)
        }
    }

    private func change(failed: String, _ ask: () async throws -> Void) async {
        guard !changing else { return }
        changing = true
        problem = nil
        defer { changing = false }
        do {
            try await ask()
        } catch let APIError.clientError(status, message) where status == 400 {
            // At ten in this app's words, with "Your watches" under them; anything else in the server's own.
            let isFull = message?.contains("WATCH_LIMIT") == true
            problem = isFull ? ShopWatches.full : APIError.friendlyClientMessage(message) ?? failed
        } catch {
            problem = failed
        }
    }

    /// A watch around another area looks there, not here; watching here moves it. Without a point for this search (it is
    /// around the home) there is nothing to hold it against.
    func isElsewhere(_ ask: Ask) -> Bool {
        guard let here = ask.around, let watch, let lat = watch.latitude, let lng = watch.longitude else { return false }
        let degreesAMile = 1.0 / 69
        return abs(lat - here.latitude) > degreesAMile || abs(lng - here.longitude) > degreesAMile * 1.4
    }

    /// Its alerts are off: it tells nothing until it goes on.
    var isPaused: Bool {
        watch?.notify == false
    }

    func goOn(_ ask: Ask) async {
        guard let watch else { return }
        await change(failed: "That didn\u{2019}t go on. Try again.") {
            let on = ShopWatchEndpoints.change(id: watch.id, ChangeShopWatchBody(paused: false))
            _ = try await self.api.request(on, as: ShopWatchAnswerDTO.self)
        }
        await readWatch(ask)
    }

    /// "Jan 28".
    var endText: String? {
        watch.flatMap(Self.end)?.formatted(.dateTime.month(.abbreviated).day())
    }

    private static func end(of watch: SavedItemSearchDTO) -> Date? {
        if let ends = StorefrontTime.date(watch.endsAt) { return ends }
        guard let text = watch.createdAt else { return nil }
        // With fractions of a second or without, as the database wrote it.
        let start = (try? Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
        return start?.addingTimeInterval(Double(days) * 24 * 60 * 60)
    }

    private static func same(_ one: String?, _ other: String) -> Bool {
        func plain(_ text: String) -> String {
            SearchWords.withOneApostrophe(text).lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
        }
        return plain(one ?? "") == plain(other)
    }
}
