//
//  StorefrontCheckoutModel.swift
//  Pantopus
//
//  Ordering what is in the bag (Wave D). The server prices every change (`…/orders/preview`), so each line, the tax, the
//  coupon and the total on screen are its own. A card order is held, not charged, until the business accepts: the order
//  is made first, Stripe's PaymentSheet holds the card, and the server asks Stripe (`…/confirm-auth`) before anything
//  is called ordered. Backing out of the sheet lets the order, the stock and the coupon go.
//
//  One order, however it is interrupted: the request id is kept with the bag before the server is asked, so an answer
//  that was lost is asked for again and never ordered twice.
//

import Foundation
import Observation

@Observable
@MainActor
final class StorefrontCheckoutModel {
    enum Tip: Hashable {
        case none
        case percent(Int)
        case custom(cents: Int)
    }

    let businessId: String
    let businessName: String
    let places: [Storefront.Place]
    /// The locations of each item that isn't sold at all of them.
    let soldAt: [String: [String]]
    /// The shop takes orders for a time the buyer chooses (Phase C1).
    let offersLater: Bool
    /// The items that are offered as a batch, as the page knew them (`+When`).
    let batches: [String: ItemBatchDTO]
    /// Where to park, while the shop brings orders out (`+Car`).
    let parkAt: String?
    /// The server says it doesn't any more: the page can be minutes old.
    var carOff = false
    let times: PickupTimes
    /// Brought instead of picked up, where the shop does that (`+Delivery`).
    let delivery = BagDelivery()
    var preview: StorefrontPreviewDTO?
    private(set) var isPricing = false
    var isPlacing = false
    var problem: StorefrontProblem?
    /// A line that isn't a refusal: a price that changed, a coupon taken off, a card that was declined.
    var notice: String?
    /// Something that worked, said until the bag changes: the phone is verified.
    private(set) var goodNews: String?
    /// What can be verified to pay at pickup, read once the server asks for it.
    private(set) var proof: PickupProof?
    /// The gift cards that can pay here (`StorefrontCheckoutSheet+GiftCard`).
    var giftCards: [GiftCardDTO] = []
    var giftCardProblem: String?
    var isAddingGiftCard = false
    @ObservationIgnored var askedForGiftCards = false
    /// The bag couldn't be priced at all (offline, a server fault): Try again.
    var pricingFailed: String?
    private(set) var coupons: [SavedCouponDTO] = []
    /// A bag that is brought is paid by card; how they would pay at pickup stands meanwhile.
    var mode: StorefrontPaymentMode {
        delivery.isOn ? .prepaid : pickupMode
    }

    private var pickupMode: StorefrontPaymentMode
    var tip: Tip = .none
    /// The code they typed wasn't taken: it stays in its box to be corrected.
    private(set) var codeRefused = false
    /// The order, once it is in: the sheet becomes its tracker.
    var placed: StorefrontOrderDTO?
    /// The ended order they were told of whose money isn't back yet: another tap after that is their own choice.
    @ObservationIgnored var toldOf: String?
    /// Whose bag it is: another person signing in meanwhile keeps theirs.
    @ObservationIgnored let owner: String?
    /// "Schedule" is picked, with or without a time yet.
    var isScheduling = false
    /// Why the time they had is gone, said where the next one is chosen.
    var timeLost: String?

    let api: APIClient
    let bags: StorefrontBags
    /// Nil: a sheet of its own for each order, so that its button names the amount.
    let checkout: CheckoutCoordinator?
    private var pricing: Task<Void, Never>?
    @ObservationIgnored var homesTask: Task<Void, Never>?
    /// Only the answer to what was asked last counts.
    @ObservationIgnored private var asks = 0
    /// The one read of what can be verified; let go when the bag changes, so an old answer is never written back.
    @ObservationIgnored private var proofTask: Task<Void, Never>?
    private var chosenMode = false
    /// They said as soon as possible themselves: a closed shop then says so, and doesn't switch it back.
    @ObservationIgnored var choseNow = false
    /// "Schedule" came from a closed location, not from them: another location starts at as soon as possible again.
    @ObservationIgnored var closedChoseSchedule = false
    /// The time a link asked for, until the times are read.
    @ObservationIgnored var wantedPickup: Date?

    init(
        businessId: String,
        businessName: String,
        places: [Storefront.Place] = [],
        soldAt: [String: [String]] = [:],
        startsWith mode: StorefrontPaymentMode = .prepaid,
        takesSchedule: Bool = false,
        batches: [String: ItemBatchDTO] = [:],
        parkAt: String? = nil,
        pickupAt: Date? = nil,
        api: APIClient = .shared,
        bags: StorefrontBags = .shared,
        checkout: CheckoutCoordinator? = nil
    ) {
        self.businessId = businessId
        self.businessName = businessName
        self.places = places
        self.soldAt = soldAt
        pickupMode = mode
        offersLater = takesSchedule
        self.batches = batches
        self.parkAt = parkAt
        wantedPickup = pickupAt
        times = PickupTimes(businessId: businessId, api: api)
        self.api = api
        self.bags = bags
        owner = bags.account
        self.checkout = checkout
        // A link that names a pickup time is for a pickup.
        delivery.restore(from: bags.bag(businessId), pickupAt: pickupAt)
    }

    var bag: StorefrontBag? {
        bags.bag(businessId)
    }

    var canPlace: Bool {
        guard let preview, bag != nil, !needsTime, !timeGone, !asksForNewTotal, !carGone, linesNotHere.isEmpty,
              isReadyToBring(preview) else { return false }
        return preview.valid && problem == nil && pricingFailed == nil && !isPricing && !isPlacing
    }

    /// The coupons that could go on: not the one already there, nor one for the counter only.
    var offeredCoupons: [SavedCouponDTO] {
        guard mode == .prepaid, bag?.coupon == nil, bag?.usesReward != true else { return [] }
        return coupons.filter { $0.place != "in_store" }
    }

    // MARK: - Opening

    func open() async {
        guard placed == nil else { return }
        async let saved = readCoupons()
        await settleAttempt()
        guard placed == nil else { return }
        await openTimes()
        // What became of an order on file stays said.
        await price(saying: notice)
        coupons = await saved
    }

    private func readCoupons() async -> [SavedCouponDTO] {
        let answer: SavedCouponsResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.usableCoupons(businessId: businessId),
            api: api
        )
        return answer?.coupons ?? []
    }

    // MARK: - Changing the bag

    func setQuantity(_ quantity: Int, of line: StorefrontBagLine) {
        bags.setQuantity(quantity, of: line.id, businessId: businessId)
        changed()
    }

    func setNote(_ note: String) {
        bags.setNote(String(note.prefix(300)), businessId: businessId)
    }

    func setPlace(_ id: String?) {
        bags.setLocation(id, businessId: businessId)
        if closedChoseSchedule {
            closedChoseSchedule = false
            isScheduling = false
        }
        // The other place has hours of its own.
        if bag?.owesTime == true, takesSchedule { (isScheduling, timeLost) = (true, "Choose your pickup time again.") }
        changed()
    }

    func pay(_ mode: StorefrontPaymentMode) {
        guard mode != pickupMode else { return }
        chosenMode = true
        pickupMode = mode
        changed()
    }

    func setTip(_ tip: Tip) {
        guard tip != self.tip else { return }
        self.tip = tip
        changed(after: .zero)
    }

    func apply(_ coupon: SavedCouponDTO) {
        bags.setCoupon(.init(deliveryId: coupon.deliveryId, code: nil, label: coupon.label), businessId: businessId)
        changed(after: .zero)
    }

    func apply(code: String) {
        let code = code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard !code.isEmpty else { return }
        codeRefused = false
        bags.setCoupon(.init(deliveryId: nil, code: code, label: code), businessId: businessId)
        changed(after: .zero)
    }

    func useReward(_ on: Bool) {
        bags.setReward(on, businessId: businessId)
        changed(after: .zero)
    }

    func removeCoupon() {
        bags.setCoupon(nil, businessId: businessId)
        changed(after: .zero)
    }

    /// The bag isn't what was priced: the old refusal says nothing about it any more.
    func changed(after delay: Duration = .milliseconds(300)) {
        asks += 1
        notice = nil
        goodNews = nil
        problem = nil
        stopAskingForProof()
        guard bag != nil else {
            pricing?.cancel()
            preview = nil
            isPricing = false
            return
        }
        pricing?.cancel()
        isPricing = true
        pricing = Task { [weak self] in
            if delay > .zero { try? await Task.sleep(for: delay) }
            guard !Task.isCancelled else { return }
            await self?.price()
        }
    }

    // MARK: - Pricing

    func body(tipCents: Int) -> StorefrontOrderBody? {
        guard let bag else { return nil }
        var body = StorefrontOrderBody(
            locationId: pickupPlaceId,
            paymentMode: mode,
            items: bag.lines.filter { isSold($0.itemId, at: pickupPlace) }.map {
                StorefrontOrderLineBody(
                    catalogItemId: $0.itemId,
                    quantity: $0.quantity,
                    modifierOptionIds: $0.options.map(\.id),
                    itemNote: $0.note
                )
            },
            tipCents: mode == .prepaid ? tipCents : 0,
            couponCode: mode == .prepaid && bag.coupon?.deliveryId == nil ? bag.coupon?.code : nil,
            offerDeliveryId: mode == .prepaid ? bag.coupon?.deliveryId : nil,
            wayIn: bag.wayIn,
            scheduledForAt: isBringing ? deliveryTime?.startAt : timeGone ? nil : bag.pickup?.startAt,
            pickupWindowEndAt: isBringing ? deliveryTime?.endAt : timeGone ? nil : bag.pickup?.endAt,
            appliesReward: mode == .prepaid ? bag.usesReward : nil,
            giftCardId: mode == .prepaid ? bag.giftCardId : nil
        )
        body.toCar = goesToCar
        (body.delivers, body.ships) = (isBringing, isShipping)
        body.address = isBringing ? delivery.address : nil
        body.originMarks = bag.originMarks
        return body
    }

    /// Nobody hands a parcel over: no tip is asked for one.
    private func tipCents(on preview: StorefrontPreviewDTO?) -> Int {
        if isShipping { return 0 }
        return switch tip {
        case .none: 0
        case let .custom(cents): cents
        case let .percent(percent):
            // Of what the items come to once the coupon is off.
            preview.map { Int((Double(max(0, $0.subtotalCents - $0.discountCents) * percent) / 100).rounded()) } ?? 0
        }
    }

    func price(saying note: String? = nil) async {
        guard var request = body(tipCents: tipCents(on: preview)) else { return }
        guard !request.items.isEmpty else {
            // Nothing in the bag is sold at this location: its lines say so, and there is nothing to price.
            preview = nil
            isPricing = false
            return
        }
        request.seenTotalCents = isBringing ? nil : seenCents
        isPricing = true
        asks += 1
        let mine = asks
        defer { if isLast(mine) { isPricing = false } }
        do {
            var answer: StorefrontPreviewDTO = try await StorefrontAPI.send(
                StorefrontEndpoints.preview(businessId: businessId, body: request), api: api
            )
            guard isLast(mine), bag != nil else { return }
            // A percent is of the new subtotal, which is only known now.
            let tip = tipCents(on: answer)
            if mode == .prepaid, tip != request.tipCents, var again = body(tipCents: tip) {
                again.seenTotalCents = request.seenTotalCents
                answer = try await StorefrontAPI.send(StorefrontEndpoints.preview(businessId: businessId, body: again), api: api)
                guard isLast(mine), bag != nil else { return }
            }
            take(answer, saying: note)
        } catch let failure as StorefrontFailure {
            guard isLast(mine) else { return }
            if failure.refusal?.field == "tip_cents", tip != .none {
                // Only the tip was too much: the order is priced without it, and the sentence says so.
                tip = .none
                await price(saying: failure.message(or: "That tip can't be added. Pick another."))
                return
            }
            notPriced(failure)
        } catch {}
    }

    private func take(_ answer: StorefrontPreviewDTO, saying note: String?) {
        pricingFailed = nil
        notice = note
        // The way to pay this shop really takes, unless the person picked one themselves.
        if !chosenMode, mode == .prepaid, !answer.modes.prepaid, answer.modes.payAtPickup, !isBringing {
            pickupMode = .payAtPickup
            changed(after: .zero)
            return
        }
        // It can't be brought after all, or is asked about anew.
        guard takeWays(answer) else { return }
        preview = answer
        if let coupon = answer.coupon, !coupon.applied, let said = coupon.error, bag?.coupon != nil {
            // Off the bag, so it doesn't stand in the way; the sentence says why. One they count on is asked about (`asksForNewTotal`).
            codeRefused = bag?.coupon?.deliveryId == nil
            bags.loseCoupon(forLater: coupon.reason == "not_for_later", businessId: businessId)
            notice = said
        } else if let label = answer.coupon?.label, answer.coupon?.applied == true, let kept = bag?.coupon,
                  kept.label != label || bag?.expectsLess != true {
            bags.countCoupon(as: label, businessId: businessId)
        }
        if let loyalty = answer.loyalty, !loyalty.applied, let said = loyalty.error, bag?.usesReward == true, mode == .prepaid {
            bags.setReward(false, businessId: businessId)
            notice = said
        }
        takeGiftCard(answer)
        // What is wrong with the bag itself comes before the shop's being closed, which a later time gets around.
        let codes: [StorefrontRefusalCode] = [.noSharedPickupTime, .outOfStock]
        let warnings = warningsBesideDelivery(warningsBesideCar(answer))
        let first = codes.lazy.compactMap { code in warnings.first { $0.code == code.rawValue } }.first ?? warnings.first
        problem = first.map {
            StorefrontProblem.reading(
                code: $0.code,
                message: $0.message,
                details: $0.details,
                cardTaken: answer.modes.prepaid && mode == .payAtPickup,
                pickupTaken: answer.modes.payAtPickup && mode == .prepaid,
                scheduleTaken: takesSchedule && bag?.pickup == nil
            )
        }
        askForProof()
        takeTime(answer)
    }

    private func notPriced(_ failure: StorefrontFailure) {
        guard let refusal = failure.refusal, failure.code != nil else {
            pricingFailed = failure.message(or: "Couldn't price your bag. Please try again.")
            return
        }
        pricingFailed = nil
        if isRefusedDelivery(refusal) { return }
        preview = nil
        problem = StorefrontProblem.reading(
            code: refusal.code,
            message: refusal.message,
            details: refusal.details,
            cardTaken: false,
            pickupTaken: false
        )
    }
}

extension StorefrontCheckoutModel {
    func retryPricing() async {
        await price()
    }

    private func isLast(_ ask: Int) -> Bool {
        ask == asks && !Task.isCancelled
    }
}

// MARK: - Options chosen again, and what can't be had

extension StorefrontCheckoutModel {
    /// Why a line's options can't be chosen again now, said on the line.
    struct CantChoose: Error {
        let words: String
    }

    /// A line's item as it is sold now, for its options to be chosen again. Reading the page for it is not a page view.
    func readItem(of line: StorefrontBagLine) async throws(CantChoose) -> StorefrontItem {
        let page = BusinessProfileViewModel(businessId: businessId, countsView: false)
        guard await page.readPage(), case let .loaded(content) = page.state, let menu = content.storefront else {
            throw CantChoose(words: "Couldn't read what they have now. Check your connection and try again.")
        }
        var item = menu.item(line.itemId)
        if item == nil { item = await page.menuItems([line.itemId], places: menu.places)?.first }
        guard let item, item.canOrder, item.inStock else {
            throw CantChoose(words: "It can't be ordered right now. Take it out to go on.")
        }
        return item
    }

    func change(_ line: StorefrontBagLine, to new: StorefrontBagLine) {
        bags.change(line.id, to: new, businessId: businessId)
        changed(after: .zero)
    }

    func takeOutSoldOut() {
        guard let problem, !problem.short.isEmpty else { return }
        // As many as there are stay in; what there is none of leaves.
        for line in bag?.lines ?? [] {
            guard let left = problem.left(of: line) else { continue }
            bags.setQuantity(min(left, line.quantity), of: line.id, businessId: businessId)
        }
        changed()
    }
}

// MARK: - Proof to pay at pickup

extension StorefrontCheckoutModel {
    /// Paying at pickup needs a verified phone or home: which of them this person can verify is read now.
    func askForProof() {
        guard let problem, problem.fix == .verify, proof == nil, proofTask == nil else { return }
        let ways = problem.verifyWith
        proofTask = Task { [weak self] in
            guard let self else { return }
            let read = await PickupProof.read(ways: ways, api: api)
            // Let go since: a newer read, if one is needed, is its own.
            guard !Task.isCancelled else { return }
            proofTask = nil
            if self.problem?.fix == .verify { proof = read }
        }
    }

    private func stopAskingForProof() {
        proofTask?.cancel()
        proofTask = nil
    }

    /// Their phone is proven: the bag goes straight on with paying at pickup.
    func phoneVerified() async {
        stopAskingForProof()
        proof = nil
        problem = nil
        await price()
        if problem == nil, pricingFailed == nil { goodNews = "Your phone is verified. You can pay at pickup." }
    }
}

extension Notification.Name {
    /// An order was placed, cancelled or moved on: lists of orders read again.
    static let storefrontOrdersChanged = Notification.Name("storefrontOrdersChanged")
}
