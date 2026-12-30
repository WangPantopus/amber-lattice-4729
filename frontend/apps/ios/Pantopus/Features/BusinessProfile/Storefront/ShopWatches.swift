//
//  ShopWatches.swift
//  Pantopus
//
//  A person's shop watches, read and changed: for an item's sheet (`StorefrontWatchItem`), for "Watch for this" and for "Your
//  watches". The same as web's `ShopWatches.tsx` and Android's.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class ShopWatches {
    struct Problem: Equatable {
        /// The watch it is about, or one of the two below.
        let about: String
        let text: String
    }

    static let starting = "start"
    static let all = "all"
    static let days = 30
    /// At ten the server refuses another one: here it is said with the button that helps.
    static let full = "You\u{2019}re watching 10 things already. Stop one of your watches first."

    private(set) var list: ShopWatchListDTO?
    /// They couldn't be read, which isn't the same as none.
    private(set) var isUnread = false
    /// What is being changed; one thing at a time.
    private(set) var busy: String?
    /// The next watch moves up under the finger that stopped one: a second quick tap isn't meant for it.
    private var restsUntil = Date.distantPast
    private(set) var problem: Problem?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read() async {
        isUnread = false
        do {
            list = try await StorefrontAPI.send(ShopWatchEndpoints.list(), api: api)
        } catch {
            if !(error is CancellationError), !Task.isCancelled { isUnread = true }
        }
    }

    /// - Returns: whether they had this watch already, so that it was changed; nil when nothing was started.
    func start(_ body: StartShopWatchBody) async -> Bool? {
        var updated: Bool?
        await change(Self.starting, said: "The watch has started.") {
            let answer: ShopWatchAnswerDTO = try await StorefrontAPI.send(ShopWatchEndpoints.start(body), api: self.api)
            updated = answer.updated ?? false
            SavedChange.tell("item_search", answer.watch.id, saved: true)
        }
        return updated
    }

    func pause(_ watch: ShopWatchDTO, _ paused: Bool) async {
        await change(watch.id, said: paused ? "The watch is paused." : "The watch goes on.") {
            let _: ShopWatchAnswerDTO = try await StorefrontAPI.send(
                ShopWatchEndpoints.change(id: watch.id, ChangeShopWatchBody(paused: paused)), api: self.api
            )
        }
    }

    /// For 30 days from now: one that runs goes on longer, one that is over runs again.
    func renew(_ watch: ShopWatchDTO) async {
        await change(watch.id, said: "Watching for \(Self.days) days from today.") {
            let _: ShopWatchAnswerDTO = try await StorefrontAPI.send(
                ShopWatchEndpoints.change(id: watch.id, ChangeShopWatchBody(days: Self.days)), api: self.api
            )
        }
    }

    func stop(_ watch: ShopWatchDTO) async {
        await change(watch.id, said: watch.isOver ? "The watch is removed." : "The watch is stopped.") {
            let _: EmptyResponse = try await StorefrontAPI.send(ItemSearchEndpoints.delete(id: watch.id), api: self.api)
            SavedChange.tell("item_search", watch.id, saved: false)
        }
        restsUntil = Date().addingTimeInterval(0.8)
    }

    func pauseAll(_ paused: Bool) async {
        await change(Self.all, said: paused ? "All watches are paused." : "All watches go on.") {
            let _: ShopWatchListDTO = try await StorefrontAPI.send(ShopWatchEndpoints.pauseAll(paused), api: self.api)
        }
    }

    func forget(_ about: String) {
        if problem?.about == about { problem = nil }
    }

    private func change(_ about: String, said: String, _ ask: () async throws -> Void) async {
        guard busy == nil, Date() > restsUntil else { return }
        busy = about
        problem = nil
        do {
            try await ask()
            AccessibilityNotification.Announcement(said).post()
        } catch {
            problem = Problem(about: about, text: Self.words(error))
        }
        // Read again also after a refusal: it may have been stopped on another phone.
        await read()
        busy = nil
    }

    private static func words(_ error: Error) -> String {
        let failed = "That didn\u{2019}t work. Try again."
        guard case let .refused(refusal)? = error as? StorefrontFailure, [400, 404].contains(refusal.status) else { return failed }
        return refusal.code == "WATCH_LIMIT" ? full : refusal.message ?? failed
    }
}

// MARK: - Words

extension ShopWatchDTO {
    var isOver: Bool {
        state == "told" || state == "ended"
    }

    var isPaused: Bool {
        state == "paused"
    }

    /// Starting it again now would have it go on longer, by a day at least. A pickup day can't be watched longer than it lasts.
    var canGoOnLonger: Bool {
        guard pickupDay == nil, !isPaused else { return false }
        let ends = StorefrontTime.date(endsAt) ?? .distantPast
        return isOver || ends < Date(timeIntervalSinceNow: Double(ShopWatches.days - 1) * 24 * 60 * 60)
    }

    /// "Jan 28". A watch for a pickup day ends as that day does.
    private var lastDay: String {
        if let pickupDay, let day = try? Date(pickupDay, strategy: .iso8601.year().month().day()) {
            // A day of the calendar, not a moment: read in the zone it was written in.
            var style = Date.FormatStyle.dateTime.month(.abbreviated).day()
            style.timeZone = .gmt
            return day.formatted(style)
        }
        return StorefrontTime.date(endsAt).map(Self.day) ?? ""
    }

    var stateWords: String {
        switch state {
        case "told":
            let day = StorefrontTime.date(toldAt).map { " on \(Self.day($0))" } ?? ""
            return "We told you\(day), so this watch is over."
        case "ended": return "Ended \(lastDay)."
        case "paused": return "Paused. It ends \(lastDay) either way."
        case _ where resting == true:
            return "Everything is paused, so this watch rests too. Resume in Taken care of. It ends \(lastDay) either way."
        default: return ["Watching until \(lastDay).", alreadyWords, checkedWords].compactMap(\.self).joined(separator: " ")
        }
    }

    private var alreadyWords: String? {
        guard soAlready == true else { return nil }
        switch wish.flatMap(ShopWatchWish.init(rawValue:)) {
        case .stock: return "It\u{2019}s in stock now, so we\u{2019}ll tell you the next time it comes back."
        case .price: return "It costs that now, so we\u{2019}ll tell you the next time it does."
        case .pickup: return "A time is open now, so we\u{2019}ll tell you the next time one opens."
        case nil: return nil
        }
    }

    private var checkedWords: String {
        let isLate = checkLate == true
        guard let at = StorefrontTime.date(checkedAt) else {
            return isLate ? "We haven\u{2019}t been able to check yet." : "Not checked yet."
        }
        let time = StorefrontTime.clock(at)
        let when = Calendar.current.isDateInToday(at) ? time : "\(Self.day(at)), \(time)"
        return isLate ? "We couldn\u{2019}t check since \(when), so things may have changed." : "Last checked \(when)."
    }

    /// What it is for; `named`: with the shop, which its own item's sheet says already.
    func about(named: Bool) -> String {
        let miles = radiusMiles.map { " within \(Int($0)) mi" } ?? ""
        let wish = kind == "words" ? "From shops or people\(miles)" : wishText
        return [optionsText, wish, named ? businessName : nil, locationName].compactMap(\.self).joined(separator: " \u{00B7} ")
    }

    private static func day(_ date: Date) -> String {
        date.formatted(.dateTime.month(.abbreviated).day())
    }
}
