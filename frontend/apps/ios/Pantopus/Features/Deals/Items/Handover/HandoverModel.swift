//
//  HandoverModel.swift
//  Pantopus
//
//  An item changing hands with its buyer's card held (`docs/product/deal-agent/09-commitment-contract.md`, section 5.1), for either
//  of the two. Everything is drawn from the server's `reservation.now`, read again after every step and every few seconds while
//  somebody stands at the door. Only the buyer's own yes charges the card: here, or as a code they give the seller.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HandoverModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Step: Equatable {
        case hold, yes, cancel, problem, dontHave, stillHave, handedOver, code, time
    }

    enum Sheet: String, Identifiable {
        case problem, cancel, code

        var id: String {
            rawValue
        }
    }

    /// Asked before a step that can't be undone.
    struct Question: Identifiable {
        let step: Step
        let title: String
        let body: String
        let yes: String
        let no: String

        var id: String {
            title
        }
    }

    /// Why a step didn't happen, in the server's words. Or that it arrived, where the page alone wouldn't say so.
    struct Said: Equatable {
        let step: Step
        let words: String
    }

    let listingId: String
    /// Nil: whichever is under way. Once one was found the page stays with it, wherever it stands.
    private var offerId: String?
    /// What changes hands, for its name and its photo.
    private(set) var listing: ListingDTO?
    @ObservationIgnored let named: String?
    private(set) var stage = Stage.reading
    private(set) var offer: ListingOfferDTO?
    private(set) var busy: Step?
    var said: Said?
    /// For a moment after the page changed none of its buttons takes a tap that was meant for the one before.
    private(set) var isSettling = false
    var sheet: Sheet?
    var asking: Question?
    /// What the buyer looked at. It isn't sent, and starts anew with other terms.
    private(set) var ticked: Set<String> = []
    /// The buyer's six digits, with what they count for.
    private(set) var code: HandoverCode?
    private(set) var isAskingForCode = false
    @ObservationIgnored private var codeKey: String?
    @ObservationIgnored private var tickedFor: String?
    @ObservationIgnored private var number = 0
    @ObservationIgnored private let api: APIClient

    init(listingId: String, offerId: String?, title: String? = nil, api: APIClient = .shared) {
        self.listingId = listingId
        self.offerId = offerId
        named = title
        self.api = api
        // At a door without a connection the page may never load, and the code is on this phone.
        code = KeptHandoverCodes.code(listingId: listingId, offerId: offerId)
    }

    // MARK: What is there

    var now: HandoverNow? {
        offer?.reservation?.now
    }

    var confirm: ListingConfirm? {
        offer?.checkout?.confirm
    }

    var isSeller: Bool {
        offer.map { $0.sellerId == Self.me } ?? false
    }

    /// Nothing can be tapped: a step is on its way, or the page has just changed.
    var rests: Bool {
        busy != nil || isSettling || !NetworkMonitor.shared.isOnline
    }

    /// "$230".
    var price: String {
        DealMoney.text(cents: confirm?.totalCents ?? Int(((offer?.amount ?? 0) * 100).rounded()))
    }

    var partner: ListingOfferUserDTO? {
        isSeller ? offer?.buyer : offer?.seller
    }

    /// "Jamie"; nil where the server names nobody.
    var partnerName: String? {
        partner?.displayName?.split(separator: " ").first.map(String.init)
    }

    /// When the buttons at the door begin to work, said once where several wait for it.
    var opens: String? {
        now?.problem?.why ?? now?.code?.why
    }

    var hasTickedAll: Bool {
        (confirm?.checks ?? []).allSatisfy { ticked.contains($0.key) }
    }

    func toggle(_ check: HandoverCheck) {
        ticked.formSymmetricDifference([check.key])
    }

    private static var me: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// The newest with something to say. One that was canceled says so for two days, but not over another that goes on.
    static func underWay(in offers: [ListingOfferDTO]) -> ListingOfferDTO? {
        let shown = offers.filter { $0.reservation?.now != nil }
        let live = shown.filter { $0.reservation?.now?.state != "canceled" }
        return (live.isEmpty ? shown : live).max { ($0.updatedAt ?? "") < ($1.updatedAt ?? "") }
    }

    /// Without a name for one: what goes on, else whoever it is kept for, else what became of the last.
    private static func chosen(in offers: [ListingOfferDTO]) -> ListingOfferDTO? {
        let found = underWay(in: offers)
        guard found == nil || found?.reservation?.now?.state == "canceled" else { return found }
        return offers.first { $0.status == "accepted" } ?? found
    }

    private static func key(_ now: HandoverNow?) -> String? {
        now.map { "\(standing($0) ?? "")|\($0.title)|\($0.time?.open?.id ?? "")" }
    }

    // MARK: Reading

    func read() async {
        number += 1
        let read = number
        do {
            let list: ListingOffersResponse = try await api.request(ListingOffersEndpoints.list(listingId: listingId))
            guard read == number else { return }
            take(offerId.map { id in list.offers.first { $0.id == id } } ?? Self.chosen(in: list.offers))
        } catch {
            guard read == number, !Task.isCancelled else { return }
            // What was there stays; its buttons ask the server anyway.
            if offer == nil { stage = .unread(DealWords.reading(error)) }
        }
        if listing == nil, let detail: ListingDetailResponse = try? await api.request(ListingsEndpoints.detail(id: listingId)) {
            listing = detail.listing
        }
    }

    private func take(_ fresh: ListingOfferDTO?) {
        let before = Self.key(now)
        let isFirst = stage != .ready
        offer = fresh
        offerId = fresh?.id ?? offerId
        stage = .ready
        if !isFirst, before != Self.key(now) { settle() }
        // Other terms are looked at anew.
        if tickedFor != confirm?.termsKey { (ticked, tickedFor) = ([], confirm?.termsKey) }
        if !hasPlace(sheet) { sheet = nil }
        keepCode()
    }

    /// What an open sheet speaks of is still there: a code that was used, or a problem somebody else ended, closes it.
    private func hasPlace(_ sheet: Sheet?) -> Bool {
        switch sheet {
        case .cancel: now?.cancel?.reasons != nil
        case .problem: now?.problem != nil
        case .code: now?.code != nil
        case nil: true
        }
    }

    private func settle() {
        isSettling = true
        // What was asked or refused spoke of the state before.
        (asking, said) = (nil, nil)
        AccessibilityNotification.Announcement(now?.title ?? "").post()
        Task {
            try? await Task.sleep(for: .milliseconds(1500))
            isSettling = false
        }
    }

    /// How often the page is read again, and when a button's time comes. While it stays the same, the same reading goes on.
    var rhythm: Rhythm {
        let times = [
            confirm?.opensAt, now?.cancel?.freeUntil, now?.code?.showFrom, code?.showFrom, now?.time?.open?.expiresAt
        ].compactMap(DealTimes.date)
        return Rhythm(seconds: seconds, next: times.filter { $0 > Date() }.min())
    }

    private var seconds: Double {
        guard let now else { return 60 }
        if now.state == "checking" { return 4 }
        // From the handover time on somebody waits at the door, whatever was said meanwhile.
        let isAtTheDoor = [
            now.handedOver?.enabled, now.handedOver?.done, now.code?.enabled, now.problem?.enabled, confirm?.enabled
        ].contains(true)
        return isAtTheDoor && now.state != "paid" ? 6 : 60
    }

    func follow(_ rhythm: Rhythm, whileOnTop isOnTop: () -> Bool) async {
        while !Task.isCancelled {
            let untilNext = rhythm.next.map { $0.timeIntervalSinceNow + 0.5 } ?? .infinity
            let wait = untilNext > 0 ? min(rhythm.seconds, untilNext) : rhythm.seconds
            try? await Task.sleep(for: .seconds(wait))
            // Under another page it waits, and reads as soon as it is on top again.
            while !Task.isCancelled, !isOnTop() {
                try? await Task.sleep(for: .seconds(1))
            }
            if !Task.isCancelled, busy == nil { await read() }
        }
    }

    // MARK: Asking first

    func asksToCancel() {
        guard let cancel = now?.cancel else { return }
        guard cancel.reasons == nil else {
            sheet = .cancel
            return
        }
        asking = Question(
            step: .cancel,
            title: isSeller ? "Cancel this sale?" : "Cancel this purchase?",
            body: cancel.line,
            yes: cancelWords,
            no: "Keep it"
        )
    }

    /// Nothing is held any more, or not yet: it is given back without a reason.
    func asksToRelease() {
        guard let label = offer?.reservation?.cancel?.label else { return }
        let words = MyItemOfferModel.letsGo(label)
        asking = Question(step: .cancel, title: words.title, body: words.body, yes: words.yes, no: words.no)
    }

    /// The button says only what surely happens: from the handover time on the seller is asked first.
    var cancelWords: String {
        isSeller ? "Cancel this sale" : now?.cancel?.asksSeller == true ? "Cancel and ask the seller" : "Cancel and release \(price)"
    }

    /// "I don't have it", "Yes, I still have it", "They have it and haven't confirmed": with the server's question, or at once.
    func asks(_ step: Step) async {
        let asks = switch step {
        case .dontHave: now?.dontHave
        case .stillHave: now?.stillHave
        case .handedOver: now?.handedOver
        default: HandoverNow.Asks?.none
        }
        guard let asks else { return }
        guard let title = asks.title else {
            await run(step)
            return
        }
        asking = Question(step: step, title: title, body: asks.body ?? "", yes: asks.yes ?? asks.label, no: asks.no ?? "Not now")
    }

    // MARK: Doing it

    /// A step without anything to say besides. True once it went.
    @discardableResult
    func run(_ step: Step) async -> Bool {
        guard let id = offer?.id else { return false }
        return switch step {
        case .cancel: await send(.cancel, ListingOffersEndpoints.letGo(listingId: listingId, offerId: id))
        case .dontHave: await send(.dontHave, ListingOffersEndpoints.dontHave(listingId: listingId, offerId: id))
        case .stillHave: await send(.stillHave, ListingOffersEndpoints.stillHave(listingId: listingId, offerId: id))
        case .handedOver: await send(.handedOver, ListingOffersEndpoints.handedOver(listingId: listingId, offerId: id))
        case .yes: await pay(id)
        case .hold: await hold(id)
        case .problem, .code, .time: false
        }
    }

    func cancel(because reason: String) async {
        guard let id = offer?.id else { return }
        await send(.cancel, ListingOffersEndpoints.letGo(listingId: listingId, offerId: id, reason: reason))
        sheet = nil
    }

    func report(_ what: String, hasIt: Bool) async {
        guard let id = offer?.id else { return }
        let (title, body) = (now?.title, HandoverProblemBody(what: what, hasIt: hasIt))
        let went = await send(.problem, ListingOffersEndpoints.problem(listingId: listingId, offerId: id, body: body))
        sheet = nil
        if went, now?.title == title { said = Said(step: .problem, words: "You\u{2019}ve told us what\u{2019}s wrong.") }
    }

    /// The seller typed the buyer's digits.
    func enter(_ digits: String) async {
        guard let id = offer?.id, digits.count == 6 else { return }
        await send(.code, ListingOffersEndpoints.confirmCode(listingId: listingId, offerId: id, code: digits))
    }

    private func pay(_ id: String) async -> Bool {
        guard let confirm, confirm.enabled != false, hasTickedAll else { return false }
        let went = await send(.yes, ListingOffersEndpoints.complete(
            listingId: listingId,
            offerId: id,
            body: CompleteListingOfferBody(totalCents: confirm.totalCents, termsKey: confirm.termsKey)
        ))
        // A yes that didn't go through may have used the code up. The next reading brings the one that counts; until then, and without
        // a connection, the digits that are here stay.
        if !went { codeKey = nil }
        return went
    }

    /// The hold ended, or never was: the card once more. The page says "held" when the server has read it at the bank.
    private func hold(_ id: String) async -> Bool {
        guard busy == nil, let pay = offer?.reservation?.pay else { return false }
        busy = .hold
        said = nil
        defer { busy = nil }
        let checkout = CheckoutCoordinator(buttonLabel: pay.button)
        switch await checkout.pay(CheckoutRequest(listingId: listingId, offerId: id)) {
        case .paid:
            for _ in 0..<8 where now?.state != "held" {
                await read()
                if now?.state != "held" { try? await Task.sleep(for: .milliseconds(1500)) }
            }
            guard now?.state != "held" else { return true }
            // The listing asks after it as well, until the bank has answered.
            if let me = Self.me { checkout.markListingConfirmationPending(userId: me, listingId: listingId, offerId: id) }
            said = Said(step: .hold, words: Self.bankIsSilent)
            return false
        case .canceled:
            return false
        case let .declined(message), let .failed(message):
            await read()
            said = Said(step: .hold, words: message)
            return false
        }
    }

    private static let bankIsSilent =
        "Your bank hasn\u{2019}t answered yet. Don\u{2019}t enter your card again: this page changes as soon as we know."

    /// One step, then the page as the server has it. True when it went.
    @discardableResult
    func send(_ step: Step, _ endpoint: Endpoint) async -> Bool {
        guard busy == nil, !isSettling else { return false }
        said = nil
        guard NetworkMonitor.shared.isOnline else {
            said = Said(step: step, words: DealWords.offline)
            return false
        }
        busy = step
        defer { busy = nil }
        let before = Self.key(now)
        do {
            let _: ListingOfferResponse = try await GigAdultAsk.send(endpoint, api: api)
            await read()
            return true
        } catch {
            let words = Self.words(for: error)
            await read()
            // Somebody was first, or only the answer got lost: then the page as it is now says it all.
            if now != nil, Self.key(now) != before { return true }
            said = Said(step: step, words: words)
            return false
        }
    }

    /// "Nothing has happened" comes with a 503 of its own, whose sentence is the server's.
    private static func words(for error: any Error) -> String {
        if case let APIError.server(_, body) = error, ["TRY_AGAIN", "PAYMENT_CHECK_FAILED"].contains(APIError.code(in: body)) {
            return APIError.friendlyClientMessage(body) ?? DealWords.unsure
        }
        return DealWords.words(for: error)
    }
}

// MARK: - Blocking

extension HandoverModel {
    /// Their hold goes as with a cancellation. The reason they chose goes along first, for Pantopus alone. Answers why it didn't work.
    func block(_ person: String, because reason: String) async -> String? {
        guard busy == nil, let id = offer?.id else { return DealWords.unsure }
        guard NetworkMonitor.shared.isOnline else { return DealWords.offline }
        busy = .cancel
        defer { busy = nil }
        let letGo = ListingOffersEndpoints.letGo(listingId: listingId, offerId: id, reason: reason)
        let went = await (try? api.request(letGo, as: ListingOfferResponse.self)) != nil
        do {
            _ = try await api.request(BlocksEndpoints.block(userId: person), as: EmptyResponse.self)
            await read()
            return nil
        } catch {
            let words = "They aren\u{2019}t blocked yet. \(DealWords.words(for: error))"
            await read()
            // The sheet may have closed with the cancellation: then the page says it.
            if went { said = Said(step: .cancel, words: words) }
            return words
        }
    }
}

// MARK: - The code

extension HandoverModel {
    /// It can be shown: from the handover time on, by this phone's own clock.
    func showsCode(at moment: Date) -> Bool {
        guard let code, !isAskingForCode else { return false }
        // The server says that it is time, whatever this phone's clock says.
        if now?.code?.enabled == true { return true }
        return DealTimes.date(code.showFrom).map { moment >= $0 } ?? false
    }

    /// Why there are no digits.
    var noCode: String {
        if code != nil { return now?.code?.why ?? "It isn\u{2019}t time yet." }
        if offer?.view?.outdated != nil { return "The seller corrected something. Look at your offer again first." }
        return NetworkMonitor.shared.isOnline
            ? "We couldn\u{2019}t load the code. Try again in a moment, or confirm here."
            : "The code isn\u{2019}t on this phone yet. It comes as soon as you\u{2019}re connected."
    }

    var codeWarning: String? {
        code?.warning ?? now?.code?.warning
    }

    /// The seller may have typed it while the bank was away: it is used up then, and another one counts. So it is asked for each time,
    /// for a few seconds at most: a poor connection at the door still shows the one that is here.
    func openCode() {
        sheet = .code
        guard NetworkMonitor.shared.isOnline, codeWanted != nil else { return }
        isAskingForCode = true
        Task {
            await getCode()
            isAskingForCode = false
        }
        Task {
            try? await Task.sleep(for: .seconds(3))
            isAskingForCode = false
        }
    }

    private var codeWanted: (key: String, body: HandoverTotalBody)? {
        isSeller ? nil : offer.flatMap(KeptHandoverCodes.wanted)
    }

    /// As soon as there is a hold it comes onto this phone, hidden; once it counts for nothing it goes.
    private func keepCode() {
        guard let wanted = codeWanted else {
            // An offer to look at again has its code back afterwards, unless the terms changed.
            if now?.code?.fetch != true { forgetCode() }
            return
        }
        // One for other terms, or another time, counts for nothing: never shown while the new one is on its way.
        if KeptHandoverCodes.isForOther(terms: wanted.key, offerId: offerId) { forgetCode() }
        if codeKey != wanted.key { Task { await getCode() } }
    }

    private func getCode() async {
        guard let id = offer?.id, let wanted = codeWanted else { return }
        do {
            let endpoint = ListingOffersEndpoints.handoverCode(listingId: listingId, offerId: id, body: wanted.body)
            let fresh: HandoverCode = try await api.request(endpoint)
            (code, codeKey) = (fresh, wanted.key)
            KeptHandoverCodes.keep(fresh, for: wanted.key, listingId: listingId, offerId: id)
        } catch {
            // Only a refusal of this code takes the old one away; without a connection, or asked too often, it stays.
            switch error as? APIError {
            case .forbidden, .notFound: forgetCode()
            case let .clientError(status, _) where status == 409: forgetCode()
            default: break
            }
        }
    }

    private func forgetCode() {
        guard code != nil || codeKey != nil else { return }
        (code, codeKey) = (nil, nil)
        KeptHandoverCodes.forget(listingId: listingId, offerId: offer?.id ?? offerId)
    }
}
