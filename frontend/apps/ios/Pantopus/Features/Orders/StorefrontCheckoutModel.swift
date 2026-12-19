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
    private(set) var preview: StorefrontPreviewDTO?
    private(set) var isPricing = false
    private(set) var isPlacing = false
    private(set) var problem: StorefrontProblem?
    /// A line that isn't a refusal: a price that changed, a coupon taken off, a card that was declined.
    private(set) var notice: String?
    /// The bag couldn't be priced at all (offline, a server fault): Try again.
    private(set) var pricingFailed: String?
    private(set) var coupons: [SavedCouponDTO] = []
    private(set) var mode: StorefrontPaymentMode
    private(set) var tip: Tip = .none
    /// The code they typed wasn't taken: it stays in its box to be corrected.
    private(set) var codeRefused = false
    /// The order, once it is in: the sheet becomes its tracker.
    private(set) var placed: StorefrontOrderDTO?

    private let api: APIClient
    private let bags: StorefrontBags
    private let checkout: CheckoutCoordinator
    private var pricing: Task<Void, Never>?
    private var chosenMode = false

    init(
        businessId: String,
        businessName: String,
        places: [Storefront.Place] = [],
        startsWith mode: StorefrontPaymentMode = .prepaid,
        api: APIClient = .shared,
        bags: StorefrontBags = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator()
    ) {
        self.businessId = businessId
        self.businessName = businessName
        self.places = places
        self.mode = mode
        self.api = api
        self.bags = bags
        self.checkout = checkout
    }

    var bag: StorefrontBag? {
        bags.bag(businessId)
    }

    var canPlace: Bool {
        guard let preview, bag != nil else { return false }
        return preview.valid && problem == nil && !isPricing && !isPlacing
    }

    /// The coupons that could go on: not the one already there, nor one for the counter only.
    var offeredCoupons: [SavedCouponDTO] {
        guard mode == .prepaid, bag?.coupon == nil else { return [] }
        return coupons.filter { $0.place != "in_store" }
    }

    // MARK: - Opening

    func open() async {
        guard placed == nil else { return }
        async let saved = readCoupons()
        await settleAttempt()
        guard placed == nil else { return }
        await price()
        coupons = await saved
    }

    /// The order just followed here, in the bag again: the sheet is a checkout once more.
    func orderAgain(_ order: StorefrontOrderDTO) {
        StorefrontReorder.fill(from: order)
        preview = nil
        problem = nil
        notice = nil
        tip = .none
        // The form is drawn again, and opens as it did the first time.
        placed = nil
    }

    private func readCoupons() async -> [SavedCouponDTO] {
        let answer: SavedCouponsResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.usableCoupons(businessId: businessId),
            api: api
        )
        return answer?.coupons ?? []
    }

    /// The app was closed while an order was going through: what became of it comes first.
    private func settleAttempt() async {
        guard let orderId = bag?.attempt?.orderId else { return }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.confirmCard(orderId: orderId), api: api)
            finish(answer.order)
        } catch let failure as StorefrontFailure where failure.refusal != nil {
            // Never held, or let go since: nothing was charged and a new order can start.
            bags.setAttempt(nil, businessId: businessId)
            _ = try? await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), as: StorefrontOrderResponse.self, api: api)
        } catch {}
    }

    // MARK: - Changing the bag

    func setQuantity(_ quantity: Int, of line: StorefrontBagLine) {
        bags.setQuantity(quantity, of: line.id, businessId: businessId)
        changed()
    }

    func takeOutSoldOut() {
        guard let problem, !problem.short.isEmpty else { return }
        // As many as there are stay in; what there is none of leaves.
        for line in bag?.lines ?? [] {
            guard let left = problem.short[line.itemId] else { continue }
            bags.setQuantity(min(left, line.quantity), of: line.id, businessId: businessId)
        }
        changed()
    }

    func setNote(_ note: String) {
        bags.setNote(String(note.prefix(300)), businessId: businessId)
    }

    func setPlace(_ id: String?) {
        bags.setLocation(id, businessId: businessId)
        changed()
    }

    func pay(_ mode: StorefrontPaymentMode) {
        guard mode != self.mode else { return }
        chosenMode = true
        self.mode = mode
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

    func removeCoupon() {
        bags.setCoupon(nil, businessId: businessId)
        changed(after: .zero)
    }

    /// The bag isn't what was priced: the old refusal says nothing about it any more.
    private func changed(after delay: Duration = .milliseconds(300)) {
        notice = nil
        problem = nil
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

    func retryPricing() async {
        await price()
    }

    // MARK: - Pricing

    private func body(tipCents: Int) -> StorefrontOrderBody? {
        guard let bag else { return nil }
        return StorefrontOrderBody(
            locationId: bag.locationId,
            paymentMode: mode,
            items: bag.lines.map {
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
            wayIn: bag.wayIn
        )
    }

    private func tipCents(on preview: StorefrontPreviewDTO?) -> Int {
        switch tip {
        case .none: 0
        case let .custom(cents): cents
        case let .percent(percent):
            // Of what the items come to once the coupon is off.
            preview.map { Int((Double(max(0, $0.subtotalCents - $0.discountCents) * percent) / 100).rounded()) } ?? 0
        }
    }

    private func price(saying note: String? = nil) async {
        guard let request = body(tipCents: tipCents(on: preview)) else { return }
        isPricing = true
        defer { if !Task.isCancelled { isPricing = false } }
        do {
            var answer: StorefrontPreviewDTO = try await StorefrontAPI.send(
                StorefrontEndpoints.preview(businessId: businessId, body: request), api: api
            )
            guard !Task.isCancelled, bag != nil else { return }
            // A percent is of the new subtotal, which is only known now.
            let tip = tipCents(on: answer)
            if mode == .prepaid, tip != request.tipCents, let again = body(tipCents: tip) {
                answer = try await StorefrontAPI.send(StorefrontEndpoints.preview(businessId: businessId, body: again), api: api)
                guard !Task.isCancelled, bag != nil else { return }
            }
            take(answer, saying: note)
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled else { return }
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
        if !chosenMode, mode == .prepaid, !answer.modes.prepaid, answer.modes.payAtPickup {
            mode = .payAtPickup
            changed(after: .zero)
            return
        }
        preview = answer
        if let coupon = answer.coupon, !coupon.applied, let said = coupon.error, bag?.coupon != nil {
            // Off the bag, so it doesn't stand in the way; the sentence says why.
            codeRefused = bag?.coupon?.deliveryId == nil
            bags.setCoupon(nil, businessId: businessId)
            notice = said
        } else if let label = answer.coupon?.label, answer.coupon?.applied == true, var kept = bag?.coupon, kept.label != label {
            kept.label = label
            bags.setCoupon(kept, businessId: businessId)
        }
        problem = answer.warnings.first.map {
            StorefrontProblem.reading(
                code: $0.code,
                message: $0.message,
                details: $0.details,
                cardTaken: answer.modes.prepaid && mode == .payAtPickup,
                pickupTaken: answer.modes.payAtPickup && mode == .prepaid
            )
        }
    }

    private func notPriced(_ failure: StorefrontFailure) {
        guard let refusal = failure.refusal, failure.code != nil else {
            pricingFailed = failure.message(or: "Couldn't price your bag. Please try again.")
            return
        }
        pricingFailed = nil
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

// MARK: - Placing it

extension StorefrontCheckoutModel {
    func place() async {
        guard canPlace, let preview, var request = body(tipCents: preview.tipCents), let bag else { return }
        isPlacing = true
        notice = nil
        defer { isPlacing = false }
        let note = bag.note.trimmingCharacters(in: .whitespacesAndNewlines)
        request.customerNote = note.isEmpty ? nil : note
        request.expectedTotalCents = preview.totalCents
        var attempt = attempt(for: request, in: bag)
        var answer: StorefrontOrderPlacedResponse
        do {
            answer = try await send(request, as: attempt)
            // The same request answers the order it made before, even one that came to nothing since: this tap is
            // then an order of its own.
            if Self.cameToNothing(answer.order) {
                attempt = .init(requestId: UUID().uuidString.lowercased(), terms: attempt.terms, orderId: nil)
                answer = try await send(request, as: attempt)
            }
        } catch let failure as StorefrontFailure {
            await notPlaced(failure)
            return
        } catch {
            return
        }
        guard !Self.cameToNothing(answer.order) else {
            bags.setAttempt(nil, businessId: businessId)
            notice = "Couldn't start your order. Please try again."
            return
        }
        guard let payment = answer.payment else {
            finish(answer.order)
            return
        }
        // Written down before the card is asked for: from here on the order can always be asked about.
        var started = attempt
        started.orderId = answer.order.id
        bags.setAttempt(started, businessId: businessId)
        await hold(payment, order: answer.order)
    }

    /// Sends the order under this attempt's request id, written down first so a lost answer can be asked for again.
    private func send(_ body: StorefrontOrderBody, as attempt: StorefrontBag.Attempt) async throws -> StorefrontOrderPlacedResponse {
        var request = body
        request.clientRequestId = attempt.requestId
        bags.setAttempt(attempt, businessId: businessId)
        return try await StorefrontAPI.send(StorefrontEndpoints.placeOrder(businessId: businessId, body: request), api: api)
    }

    /// An order this bag made before that reached nobody: its card never started, its time ran out, or it was let go.
    /// (One paid at pickup that the business declined, or never answered, did reach it: that one is shown.)
    private static func cameToNothing(_ order: StorefrontOrderDTO) -> Bool {
        order.status == .cancelled || (order.paymentMode == .prepaid && (order.status == .expired || order.status == .declined))
    }

    /// The same bag keeps its request id, so asking twice makes one order.
    private func attempt(for request: StorefrontOrderBody, in bag: StorefrontBag) -> StorefrontBag.Attempt {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let terms = (try? encoder.encode(request)).flatMap { String(data: $0, encoding: .utf8) } ?? UUID().uuidString
        if let attempt = bag.attempt, attempt.terms == terms { return attempt }
        return .init(requestId: UUID().uuidString.lowercased(), terms: terms, orderId: nil)
    }

    private func hold(_ payment: StorefrontOrderPlacedResponse.Payment, order: StorefrontOrderDTO) async {
        let outcome = await checkout.present(PaymentIntentSheetParams(
            clientSecret: payment.clientSecret,
            customer: payment.customerId,
            ephemeralKey: payment.ephemeralKey,
            publishableKey: payment.publishableKey
        ))
        switch outcome {
        case .paid:
            await confirm(order)
        case .canceled:
            await letGo(order.id, saying: nil)
        case let .declined(text), let .failed(text):
            // The sheet can also end badly when the answer to a hold was lost on the way: the server is asked first.
            if await isHeld(order.id) { return }
            await letGo(order.id, saying: text)
        }
    }

    /// The card was held: the server asks Stripe, and only then is it ordered.
    private func confirm(_ order: StorefrontOrderDTO) async {
        if await isHeld(order.id) { return }
        // Not known yet. Stripe tells the server itself, so the tracker shows it coming in.
        finish(order)
    }

    /// True when the order is in, and the sheet shows it.
    private func isHeld(_ orderId: String) async -> Bool {
        for wait in [0, 1, 2] {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            let answer: StorefrontOrderResponse? = try? await StorefrontAPI.send(
                StorefrontEndpoints.confirmCard(orderId: orderId),
                api: api
            )
            if let order = answer?.order, order.status != .pendingPayment {
                finish(order)
                return true
            }
        }
        return false
    }

    /// Nothing was held, or the person backed out: the stock and the coupon are free again and the bag is as it was.
    private func letGo(_ orderId: String, saying text: String?) async {
        bags.setAttempt(nil, businessId: businessId)
        _ = try? await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), as: StorefrontOrderResponse.self, api: api)
        notice = text
    }

    private func finish(_ order: StorefrontOrderDTO) {
        bags.empty(businessId)
        NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil)
        placed = order
    }

    private func notPlaced(_ failure: StorefrontFailure) async {
        guard let refusal = failure.refusal else {
            // It may have gone through: the same request id asks again, and answers with that order.
            notice = "\(failure.message(or: "Couldn't reach Pantopus.")) Try again: you won't be charged twice."
            return
        }
        bags.setAttempt(nil, businessId: businessId)
        let read = StorefrontProblem.reading(
            code: refusal.code,
            message: refusal.message,
            details: refusal.details,
            cardTaken: preview?.modes.prepaid == true && mode == .payAtPickup,
            pickupTaken: preview?.modes.payAtPickup == true && mode == .prepaid
        )
        switch failure.code {
        case .priceChanged:
            await price(saying: read.text)
        case .couponInvalid:
            bags.setCoupon(nil, businessId: businessId)
            await price(saying: read.text)
        case .requestReused:
            notice = "Your bag changed while the last order was going through. Check My orders first, then try again."
        case .validation, nil:
            notice = failure.message(or: "Couldn't place your order. Please try again.")
        default:
            problem = read
        }
    }
}

extension Notification.Name {
    /// An order was placed, cancelled or moved on: lists of orders read again.
    static let storefrontOrdersChanged = Notification.Name("storefrontOrdersChanged")
}
