//
//  ItemOffersModel.swift
//  Pantopus
//
//  A seller's offers on one item (`docs/product/deal-agent/07-items-contract.md`, sections 5.1 and 8), in the server's order and
//  words. A yes goes out with the offer as it was on the screen: one that changed since is refused, and read again. While the
//  buyer's card is held, only their own yes charges it: the seller can ask them, and nothing else happens.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemOffersModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Step: Equatable {
        case accept, pass
        /// Another price, all in.
        case ask(cents: Int)
        /// The buyer is asked to say that they have it.
        case confirm
        /// It is done, with nothing charged: they paid another way, or there was nothing to pay.
        case finish(paidAnotherWay: Bool)
        /// The yes is taken back while nothing is held.
        case letGo
    }

    struct Question: Identifiable {
        let step: Step
        let offer: ItemInboxOffer
        let title: String
        let body: String
        let yes: String
        let no: String

        var id: String {
            "\(offer.id)|\(title)"
        }
    }

    let listingId: String
    private(set) var stage = Stage.reading
    private(set) var page: ItemInbox?
    /// What the server says of whoever it is kept for, by offer: until when, and how it changes hands.
    private(set) var kept: [String: ItemReservation] = [:]
    /// Under way, or ended a moment ago: that one may have left the list.
    private(set) var handover: ListingOfferDTO?
    /// Of which offer, and what is on its way.
    private(set) var busy: (offer: String, step: Step)?
    /// Said on an offer's own page.
    private(set) var problems: [String: String] = [:]
    var asking: Question?
    var toast: ToastMessage?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(listingId: String, api: APIClient = .shared) {
        self.listingId = listingId
        self.api = api
    }

    func offer(_ id: String) -> ItemInboxOffer? {
        page?.offers.first { $0.id == id }
    }

    /// Whoever has it, or bought it.
    var taken: ItemInboxOffer? {
        page?.offers.first(where: \.hasIt)
    }

    var picked: ItemInboxOffer? {
        page?.recommendation.flatMap { offer($0.offerId) }
    }

    /// "Sell with Pantopus", or what runs. Something free has no minimum to keep.
    var offersToSell: Bool {
        guard ItemDealsFlags.shared.isOn, let page else { return false }
        if let deal = page.deal, deal.state != "over" { return true }
        return page.status == "active" && page.askingLine != nil
    }

    /// "Three offers", "You accepted $365".
    var heading: String {
        guard let taken else { return page?.countLine ?? "Offers" }
        guard taken.view.totalCents > 0 else { return "You gave it to \(taken.firstName)" }
        return "\(taken.acceptedBy == "pantopus" ? "I" : "You") accepted \(Self.price(taken))"
    }

    static func price(_ offer: ItemInboxOffer) -> String {
        offer.view.totalCents > 0 ? DealMoney.text(cents: offer.view.totalCents) : "Free"
    }

    /// It counts as sold from the buyer's yes on, also while the bank hasn't answered or somebody looks at it.
    func isBeingPaid(_ offer: ItemInboxOffer) -> Bool {
        offer.status == "completed" && kept[offer.id]?.now.map { $0.state != "paid" } == true
    }

    /// Where one stands that isn't waiting for an answer.
    static func standing(_ offer: ItemInboxOffer) -> String? {
        switch offer.status {
        case "countered": "You asked for \(DealMoney.text(cents: offer.counterCents ?? 0)). Waiting for \(offer.firstName)."
        case "accepted": offer.acceptedBy == "pantopus" ? "I accepted this one, as you set it up." : "You accepted this one."
        case "completed": "Sold to them."
        default: nil
        }
    }

    // MARK: Reading

    func read() async {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: ItemInbox = try await api.request(ListingItemEndpoints.inbox(listingId: listingId))
            guard read == number else { return }
            page = fresh
            stage = .ready
            await readKept(read)
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealItemsFlags.shared.recheck() }
            // What was there stays; its buttons ask the server anyway.
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// Without an answer the list stays as it says.
    private func readKept(_ read: Int) async {
        let list = ListingOffersEndpoints.list(listingId: listingId)
        guard let answer: ListingOffersResponse = try? await api.request(list), read == number else { return }
        kept = Dictionary(answer.offers.compactMap { offer in offer.reservation.map { (offer.id, $0) } }) { first, _ in first }
        handover = HandoverModel.underWay(in: answer.offers)
        // A card can be held within a second of the yes, between these two answers: the list is asked once more, so both say the same.
        let isBehind = page?.offers.contains { kept[$0.id]?.now?.state == "held" && $0.view.payment?.state != "authorized" } == true
        guard isBehind, let fresh: ItemInbox = try? await api.request(ListingItemEndpoints.inbox(listingId: listingId)) else { return }
        if read == number { page = fresh }
    }

    /// Where the buyer allowed it, their card is held a few seconds after the yes. The list shows that by itself, not a minute later.
    private func readSoon() {
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            await self?.read()
        }
    }

    /// Reads again every minute, for as long as the page is shown: an offer that ran out leaves the list.
    func follow() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
            if !Task.isCancelled { await read() }
        }
    }

    // MARK: Asking first

    private func othersWait(beside offer: ItemInboxOffer) -> Bool {
        page?.offers.contains { $0.id != offer.id && $0.isLive } == true || page?.talks.contains { $0.state == "open" } == true
    }

    func asksToAccept(_ offer: ItemInboxOffer) {
        let price = Self.price(offer)
        let isFree = offer.view.totalCents == 0
        let told = othersWait(beside: offer) ? "Everyone else is told. " : ""
        asking = Question(
            step: .accept,
            offer: offer,
            title: isFree ? "Give it to \(offer.firstName)?" : "Accept \(offer.firstName)\u{2019}s \(price) offer?",
            body: told + (isFree ? "\(offer.firstName) is told that it\u{2019}s theirs." : "\(offer.firstName) still has to pay."),
            yes: isFree ? "Give it to them" : "Accept \(price)",
            no: "Not yet"
        )
    }

    func asksToPass(_ offer: ItemInboxOffer) {
        asking = Question(
            step: .pass,
            offer: offer,
            title: "Pass on \(offer.firstName)\u{2019}s offer?",
            body: "\(offer.firstName) is told that you passed, not why.",
            yes: "Pass",
            no: "Keep it"
        )
    }

    /// With nothing paid here it takes the seller's word that they were paid. The hold on a card is let go, and nobody is charged.
    func asksToFinish(_ offer: ItemInboxOffer) {
        let isHeld = offer.view.payment?.state == "authorized"
        let isUnpaid = isHeld || ["ready", "retry", "pending"].contains(offer.view.payment?.state ?? "")
        let paid = isHeld ? "The hold on their card is let go, and nobody is charged." : "Nothing was paid in Pantopus."
        asking = Question(
            step: .finish(paidAnotherWay: isUnpaid),
            offer: offer,
            title: isUnpaid ? "Were you paid another way?" : "Did \(offer.firstName) get it?",
            body: isUnpaid
                ? "\(paid) Mark it done only if \(offer.firstName) has it and you have your \(Self.price(offer))."
                : "This ends the sale.",
            yes: isUnpaid ? "Yes, mark it done" : "Mark it done",
            no: "Not yet"
        )
    }

    func asksToLetGo(_ offer: ItemInboxOffer) {
        asking = Question(
            step: .letGo,
            offer: offer,
            title: "Withdraw your acceptance?",
            body: "It\u{2019}s on sale again, and \(offer.firstName) is told.",
            yes: "Withdraw acceptance",
            no: "Keep it"
        )
    }

    // MARK: Doing it

    /// Nil where it is said elsewhere, on the offer's page or in a toast; true once it went.
    @discardableResult
    func run(_ step: Step, on offer: ItemInboxOffer) async -> Bool {
        guard busy == nil else { return false }
        problems[offer.id] = nil
        guard NetworkMonitor.shared.isOnline else {
            problems[offer.id] = DealWords.offline
            return false
        }
        busy = (offer.id, step)
        defer {
            busy = nil
            if step == .accept { readSoon() }
        }
        // Before the list is read again: after a yes nobody else waits in it.
        let done = done(step, offer)
        do {
            let _: ListingOfferResponse = try await GigAdultAsk.send(endpoint(step, offer), api: api)
            await read()
            toast = ToastMessage(text: done, kind: .success)
            return true
        } catch {
            await read()
            return settle(error, step, offer, done: done)
        }
    }

    private func settle(_ error: any Error, _ step: Step, _ offer: ItemInboxOffer, done: String) -> Bool {
        let code = DealWords.code(of: error)
        if code == "BUYER_CONFIRMS" {
            // No failure: the buyer was asked, and the sale stays as it is.
            toast = ToastMessage(text: DealWords.words(for: error), kind: .neutral)
            return true
        }
        // Only its answer may have got lost: the list as it is now says whether it happened.
        if DealWords.refused(error) == nil, happened(step, offer) {
            toast = ToastMessage(text: done, kind: .success)
            return true
        }
        var words = DealWords.words(for: error)
        if code == "OFFER_CHANGED", self.offer(offer.id)?.view.title != offer.view.title {
            words += " It said \u{201C}\(offer.view.title)\u{201D}."
        }
        if self.offer(offer.id) == nil {
            toast = ToastMessage(text: words, kind: .error)
        } else {
            problems[offer.id] = words
        }
        return false
    }

    private func endpoint(_ step: Step, _ offer: ItemInboxOffer) -> Endpoint {
        switch step {
        case .accept:
            ListingOffersEndpoints.accept(listingId: listingId, offerId: offer.id, termsKey: offer.view.termsKey)
        case .pass:
            ListingOffersEndpoints.decline(listingId: listingId, offerId: offer.id)
        case let .ask(cents):
            ListingOffersEndpoints.counter(
                listingId: listingId, offerId: offer.id, body: CounterListingOfferBody(counterAmount: Double(cents) / 100)
            )
        case .confirm:
            ListingOffersEndpoints.complete(listingId: listingId, offerId: offer.id, body: CompleteListingOfferBody())
        case .letGo:
            ListingOffersEndpoints.letGo(listingId: listingId, offerId: offer.id)
        case let .finish(paidAnotherWay):
            ListingOffersEndpoints.complete(
                listingId: listingId, offerId: offer.id, body: CompleteListingOfferBody(paidAnotherWay: paidAnotherWay)
            )
        }
    }

    private func done(_ step: Step, _ offer: ItemInboxOffer) -> String {
        switch step {
        case .accept: othersWait(beside: offer) ? "Accepted. Everyone else is told." : "Accepted. \(offer.firstName) is told."
        case .pass: "Passed."
        case let .ask(cents): "Sent. You asked for \(DealMoney.text(cents: cents))."
        case .confirm, .finish: "Done. It\u{2019}s sold."
        case .letGo: "Done. It\u{2019}s on sale again, and \(offer.firstName) is told."
        }
    }

    private func happened(_ step: Step, _ offer: ItemInboxOffer) -> Bool {
        guard stage == .ready else { return false }
        let now = self.offer(offer.id)
        return switch step {
        case .accept: now?.hasIt == true
        case .pass: now?.isLive != true
        case let .ask(cents): now?.status == "countered" && now?.counterCents == cents
        case .confirm, .finish: now?.status == "completed"
        case .letGo: now?.status != "accepted"
        }
    }
}
