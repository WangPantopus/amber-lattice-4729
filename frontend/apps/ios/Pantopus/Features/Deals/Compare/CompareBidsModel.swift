//
//  CompareBidsModel.swift
//  Pantopus
//
//  The poster's bids side by side (`docs/product/deal-agent/02-pilot-contract.md`, section 6), in the server's order and
//  words. One answer holds the list and every bid's own page, so the two always say the same. A yes goes out with the bid
//  as it was on the screen: one that moved since is refused, and the page is read again.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class CompareBidsModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    let gigId: String
    private(set) var stage = Stage.reading
    private(set) var page: GigCompareResponse?
    /// "Times are at the task: Pacific Time.", where this device has another clock.
    private(set) var clock: String?
    /// Where the task is.
    private(set) var zone = TimeZone.current
    /// Someone was hired, or the task was closed: there is nothing left to compare. Nil until the task was asked.
    private(set) var isTaskOver: Bool?
    private var isSetPrice: Bool?
    /// The bid whose booking is on its way.
    private(set) var busy: String?
    /// Whom the poster just hired, from here.
    private(set) var hired: String?
    var toast: ToastMessage?
    /// Asked before one that is reserved is free again.
    var asksToRelease: GigReservation?
    /// The bid whose money is about to be held; asked before the card form.
    var asksToHold: GigCompareBid?
    /// For a moment after one was reserved, or isn't any more, no button takes a tap that was meant for the one before.
    private(set) var isSettling = false
    /// Whoever was reserved while this page was open, and isn't any more.
    private(set) var released: GigReservation?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let acceptance: GigBidAcceptanceCoordinator
    @ObservationIgnored private var number = 0
    @ObservationIgnored private var listeners: [Task<Void, Never>] = []

    init(gigId: String, api: APIClient = .shared) {
        self.gigId = gigId
        self.api = api
        acceptance = GigBidAcceptanceCoordinator(api: api, checkout: CheckoutCoordinator())
    }

    func bid(_ id: String) -> GigCompareBid? {
        page?.bids.first { $0.id == id }
    }

    /// The poster names the price, so people make offers. Until the task answered, the words of the count tell.
    var speaksOfOffers: Bool {
        isSetPrice ?? (page?.speaksOfOffers == true)
    }

    var title: String {
        speaksOfOffers ? "Compare helpers" : "Compare bids"
    }

    /// The one whose payment was begun and not finished.
    var paying: GigCompareBid? {
        page?.bids.first { $0.isBeingPaid && page?.isAsked($0) != true }
    }

    /// Such a payment books nobody.
    func unfinished(_ bid: GigCompareBid) -> String? {
        guard bid.isBeingPaid, busy == nil, page?.isAsked(bid) != true else { return nil }
        let name = bid.person.name.split(separator: " ").first.map(String.init) ?? bid.person.name
        return "The payment isn\u{2019}t finished, so \(name) isn\u{2019}t booked yet."
    }

    var picked: GigCompareBid? {
        page?.recommendation.flatMap { bid($0.bidId) }
    }

    /// It stands large over the others (drawing 80B), unless one is reserved or being paid.
    var best: GigCompareBid? {
        page?.reservation == nil && page?.bids.contains(where: \.isBeingPaid) != true ? picked : nil
    }

    var others: [GigCompareBid] {
        page?.bids.filter { $0.id != best?.id } ?? []
    }

    /// What stands over the others: they fit too only where each has everything and can be booked.
    var overOthers: String? {
        guard best != nil, !others.isEmpty else { return nil }
        return others.allSatisfy { $0.isComplete && $0.review.enabled } ? "Also fits" : "Others"
    }

    /// "Cancel this booking": the sheet that a task's page has for it.
    func cancelsBooking() -> GigStopViewModel? {
        guard let actor = GigStopViewModel.currentIdentity(api: api)?.actor else { return nil }
        return GigStopViewModel(gig: gigId, actor: actor, action: .reopenBidding, api: api)
    }

    // MARK: Reading

    func read() async {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: GigCompareResponse = try await api.request(GigScopeEndpoints.compare(gigId: gigId))
            guard read == number else { return }
            let before = page?.reservation
            let isFirst = page == nil
            page = fresh
            stage = .ready
            if !isFirst, before.map({ "\($0.bidId)\($0.state)" }) != fresh.reservation.map({ "\($0.bidId)\($0.state)" }) {
                released = fresh.reservation == nil && fresh.booked == nil ? before : nil
                settle()
            }
            await readTask()
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if case APIError.notFound = error { await GigScopeFlags.shared.recheck() }
            // What was there stays; its buttons ask the server anyway.
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// What only the task itself says. Without an answer the page stays as it is.
    private func readTask() async {
        guard let detail: GigDetailResponse = try? await api.request(GigsEndpoints.detail(id: gigId)) else {
            isTaskOver = isTaskOver ?? false
            return
        }
        clock = DealTimes.note(zone: detail.gig.timeZone)
        zone = detail.gig.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        isSetPrice = detail.gig.priceStyle == .setPrice
        isTaskOver = detail.gig.status.map { $0.lowercased() != "open" } == true
    }

    /// Reads again whenever a bid comes, changes or lapses, for as long as the page is shown.
    func follow() async {
        await GigRoom.listen(gigId) { [weak self] in await self?.read() }
    }

    /// What the page waits for next: that a bid lapses, "Compare until" passes, or the time to pay for a reserved helper is over.
    var nextDue: Date? {
        [page?.reviewBy, page?.reservation?.until, page?.automaticBooking?.nextChange]
            .compactMap { DealTimes.date($0) }.filter { $0 > .now }.min()
    }

    /// Reads again right after that moment.
    func readWhenDue() async {
        guard let due = nextDue else { return }
        let wait = due.timeIntervalSinceNow + 1
        guard wait > 0, wait < 24 * 3600 else { return }
        try? await Task.sleep(for: .seconds(wait))
        if !Task.isCancelled { await read() }
    }

    private func settle() {
        isSettling = true
        Task {
            try? await Task.sleep(for: .milliseconds(1500))
            isSettling = false
        }
    }

    // MARK: Hiring

    /// They are free again, and nothing was charged.
    func release(_ reservation: GigReservation) async {
        guard busy == nil else { return }
        busy = reservation.bidId
        defer { busy = nil }
        var words: String?
        do {
            _ = try await api.request(
                GigScopeEndpoints.releaseReservation(gigId: gigId, bidId: reservation.bidId), as: JSONValue.self
            )
        } catch {
            words = DealWords.words(for: error)
        }
        await read()
        // Only the answer may have got lost: the page as it is now says whether it went. Paid on another device, it's a booking.
        if let words, page?.reservation != nil || page?.booked != nil {
            toast = ToastMessage(text: words, kind: .error)
        } else {
            toast = ToastMessage(text: "Released. Nothing was charged.", kind: .success)
        }
    }

    /// "Review $85 booking": the app's own accept and payment step, for this bid as it is on the screen and no other.
    func book(_ bid: GigCompareBid) async {
        guard busy == nil, bid.review.enabled else { return }
        guard NetworkMonitor.shared.isOnline else {
            toast = ToastMessage(text: DealWords.offline, kind: .error)
            return
        }
        busy = bid.id
        defer { busy = nil }
        let expected = GigExpectedBid(amountCents: bid.amountCents, updatedAt: bid.updatedAt)
        switch await acceptance.accept(gigId: gigId, bidId: bid.id, expected: expected) {
        case .accepted:
            hired = bid.person.name
        case .canceled:
            toast = ToastMessage(text: "Payment canceled.", kind: .neutral)
        case let .failed(words):
            toast = ToastMessage(text: words, kind: .error)
        }
        await read()
    }

    /// The payment that was begun is let go; the bid waits as before.
    func letGo(_ bid: GigCompareBid) async {
        guard busy == nil else { return }
        busy = bid.id
        defer { busy = nil }
        switch await acceptance.cancel(gigId: gigId, bidId: bid.id) {
        case .accepted: hired = bid.person.name
        case .canceled: toast = ToastMessage(text: "Payment setup canceled.", kind: .success)
        case let .failed(words): toast = ToastMessage(text: words, kind: .error)
        }
        await read()
    }

    /// The change that was asked for is taken back: the bid stands as the helper sent it.
    func takeBack(_ bid: GigCompareBid) async {
        guard busy == nil else { return }
        busy = bid.id
        defer { busy = nil }
        do {
            _ = try await api.request(GigOwnerActionsEndpoints.withdrawCounter(gigId: gigId, bidId: bid.id), as: PlaceBidResponse.self)
            toast = ToastMessage(text: "You took it back.", kind: .success)
        } catch {
            toast = ToastMessage(text: DealWords.words(for: error), kind: .error)
        }
        await read()
    }
}

extension GigCompareBid {
    /// "Hold $85.00 for Sam Okafor?"
    var holdTitle: String {
        GigHoldFirst.title(amount: Double(amountCents) / 100, name: person.name)
    }
}

extension GigCompareResponse {
    /// The instructions this task has; ones that are over are given anew.
    var liveDeal: Deal? {
        deal.flatMap { $0.state == "over" ? nil : $0 }
    }
}
