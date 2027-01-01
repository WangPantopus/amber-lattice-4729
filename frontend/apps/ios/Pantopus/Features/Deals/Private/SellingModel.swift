//
//  SellingModel.swift
//  Pantopus
//
//  Everything a person sells, in one place (`docs/product/deal-agent/08-private-matches-contract.md`, section 5). An answer goes exactly
//  where the server says, and the list is read again after it: only that says what became of it.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class SellingModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    /// The question before an answer to a private offer.
    struct Question: Identifiable {
        let id = UUID()
        let offer: ItemInboxOffer
        let control: ItemOfferView.Control
        let title: String
        let body: String
        let yes: String
        let no: String
    }

    private(set) var stage = Stage.reading
    private(set) var page: SellingPage?
    /// The private offer that is open over the list.
    var opened: String?
    var asking: Question?
    private(set) var busy: String?
    private(set) var problem: String?
    var toast: ToastMessage?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(api: APIClient = .shared) {
        self.api = api
    }

    // MARK: Reading

    func read() async {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: SellingPage = try await api.request(ListingItemEndpoints.selling())
            guard read == number else { return }
            page = fresh
            stage = .ready
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealPrivateFlags.shared.recheck() }
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// Read again while the list stands open: an offer can come at any time.
    func follow() async {
        await read()
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
            guard !Task.isCancelled else { return }
            await read()
        }
    }

    func offer(_ id: String?) -> (item: SellingItem, offer: ItemInboxOffer)? {
        guard let id else { return nil }
        for item in page?.items ?? [] {
            if let offer = item.offers.first(where: { $0.id == id }) { return (item, offer) }
        }
        return nil
    }

    func forget() {
        problem = nil
    }

    // MARK: Answering a private offer

    func ask(_ control: ItemOfferView.Control, about offer: ItemInboxOffer) {
        let isFree = offer.view.totalCents == 0
        let isYes = control.kind == "offer_accept"
        let title: String
        let body: String
        let no: String
        switch (isYes, offer.status) {
        case (true, _) where isFree:
            (title, body, no) = ("Give it to them?", "That books the pickup.", "Not yet")
        case (true, _):
            title = "Accept the \(ItemOffersModel.price(offer)) offer?"
            (body, no) = ("They have a day to pay. Any other offer stays until then.", "Not yet")
        case (false, "accepted"):
            title = "Withdraw acceptance?"
            (body, no) = ("They\u{2019}re told, and can\u{2019}t pay for it any more. Nothing was charged.", "Keep it")
        default:
            (title, body, no) = ("Pass on this offer?", "They\u{2019}re told that you passed, not why.", "Not yet")
        }
        asking = Question(offer: offer, control: control, title: title, body: body, yes: control.label, no: no)
    }

    func run(_ question: Question) async {
        guard busy == nil, let endpoint = question.control.send?.endpoint else { return }
        problem = nil
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return
        }
        busy = question.control.kind
        defer { busy = nil }
        do {
            _ = try await api.request(endpoint, as: EmptyResponse.self)
            await read()
            toast = ToastMessage(text: Self.done(question), kind: .success)
            if question.control.kind != "offer_accept" { opened = nil }
        } catch {
            let isRefused = DealWords.refused(error) != nil
            await read()
            // The answer may have arrived and only the server's word got lost: the list as it is says so.
            let now = offer(question.offer.id)?.offer
            if !isRefused, question.control.kind == "offer_accept", now?.status == "accepted" {
                toast = ToastMessage(text: Self.done(question), kind: .success)
            } else if !isRefused, question.control.kind != "offer_accept", now?.status != question.offer.status {
                // Passed on, or over by itself: either way nothing waits any more.
                toast = ToastMessage(text: "It doesn\u{2019}t wait for an answer any more.", kind: .neutral)
            } else {
                problem = isRefused ? DealWords.words(for: error) : DealWords.unsure
            }
        }
    }

    private static func done(_ question: Question) -> String {
        guard question.control.kind == "offer_accept" else {
            return question.offer.status == "accepted" ? "Withdrawn. They\u{2019}re told." : "You passed on it."
        }
        return question.offer.view.totalCents == 0 ? "The pickup is booked." : "You said yes. They have a day to pay."
    }
}
