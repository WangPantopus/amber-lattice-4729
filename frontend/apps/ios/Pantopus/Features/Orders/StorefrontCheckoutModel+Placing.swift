//
//  StorefrontCheckoutModel+Placing.swift
//  Pantopus
//
//  Placing the order in the bag (Wave D): the order is made first, Stripe's PaymentSheet holds the card, and the server
//  asks Stripe before anything is called ordered. Split out of `StorefrontCheckoutModel`.
//

import Foundation

extension StorefrontCheckoutModel {
    /// What a card would be asked for now.
    private var dueCents: Int? {
        preview.map { $0.amountDueCents ?? $0.totalCents }
    }

    /// The coupon they counted on doesn't come off: the total without it needs a yes first, for this total and this pickup time.
    var asksForNewTotal: Bool {
        guard mode == .prepaid, let newTotal = bag?.newTotal, let dueCents else { return false }
        return newTotal.agreedCents != dueCents || newTotal.agreedPickupAt != bag?.pickup?.startAt
    }

    func agreeToNewTotal() {
        guard asksForNewTotal, !isPricing, var newTotal = bag?.newTotal else { return }
        newTotal.agreedCents = dueCents
        newTotal.agreedPickupAt = bag?.pickup?.startAt
        bags.setNewTotal(newTotal, businessId: businessId)
    }

    /// Said for as long as an order from this bag may have gone in without an answer, also after the sheet was closed.
    var unknownOrder: String? {
        guard bag?.attempt != nil, !isPlacing, placed == nil else { return nil }
        return "We don't know yet if your order went through. Try again: it can't be ordered twice."
    }

    func place() async {
        guard canPlace, let preview, var request = body(tipCents: preview.tipCents), let bag else { return }
        isPlacing = true
        notice = nil
        defer { isPlacing = false }
        let note = bag.note.trimmingCharacters(in: .whitespacesAndNewlines)
        request.customerNote = note.isEmpty ? nil : note
        request.expectedTotalCents = preview.totalCents
        if preview.giftCard?.applied == true { request.expectedDueCents = preview.amountDueCents }
        let wasOpen = bag.attempt != nil
        var attempt = attempt(in: bag)
        var answer: StorefrontOrderPlacedResponse
        do {
            answer = try await send(request, as: attempt)
            // The same request answers the order it made before, even one that came to nothing since: this tap is
            // then an order of its own.
            if Self.cameToNothing(answer.order) {
                attempt = .init(requestId: UUID().uuidString.lowercased(), orderId: nil)
                answer = try await send(request, as: attempt)
            }
        } catch let failure as StorefrontFailure {
            await notPlaced(failure, wasOpen: wasOpen)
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

    /// The order just followed here, in the bag again: the sheet is a checkout once more.
    func orderAgain(_ order: StorefrontOrderDTO) {
        StorefrontReorder.fill(from: order)
        preview = nil
        problem = nil
        notice = nil
        tip = .none
        isScheduling = false
        timeLost = nil
        choseNow = false
        // The form is drawn again, and opens as it did the first time.
        placed = nil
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

    /// An order on file may have gone in: its request id goes along whatever has changed in the bag since. The server answers
    /// with that order, or says that it was another bag (`requestReused`), and never takes a second one.
    private func attempt(in bag: StorefrontBag) -> StorefrontBag.Attempt {
        bag.attempt ?? .init(requestId: UUID().uuidString.lowercased(), orderId: nil)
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
        case let .declined(text):
            if await isHeld(order.id) { return }
            // Said only once the server has let the hold go: a card sheet also ends like this when the connection drops.
            if await letGo(order.id, saying: text) { notice = "\(text) You weren\u{2019}t charged." }
        case let .failed(text):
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
    /// True when the server says the order is over, with the hold on the card gone. Until it has answered, the order stays on file.
    @discardableResult
    private func letGo(_ orderId: String, saying text: String?) async -> Bool {
        notice = text
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), api: api)
            bags.setAttempt(nil, businessId: businessId)
            return answer.order.status == .cancelled && answer.order.paymentState == .released
        } catch {
            if (error as? StorefrontFailure)?.settlesOrder == true { bags.setAttempt(nil, businessId: businessId) }
            return false
        }
    }

    func finish(_ order: StorefrontOrderDTO) {
        bags.empty(businessId)
        NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil)
        OrderLiveActivityController.shared.follow(order)
        placed = order
    }

    /// `wasOpen`: an order from before this try may have gone through.
    private func notPlaced(_ failure: StorefrontFailure, wasOpen: Bool) async {
        // Without a plain no it may have gone through, a fault at the server included: it stays on file (`unknownOrder`).
        guard failure.isPlainNo, let refusal = failure.refusal else { return }
        if failure.settlesOrder || !wasOpen { bags.setAttempt(nil, businessId: businessId) }
        let read = StorefrontProblem.reading(
            code: refusal.code,
            message: refusal.message,
            details: refusal.details,
            cardTaken: preview?.modes.prepaid == true && mode == .payAtPickup,
            pickupTaken: preview?.modes.payAtPickup == true && mode == .prepaid,
            scheduleTaken: takesSchedule && bag?.pickup == nil
        )
        switch failure.code {
        case .priceChanged:
            await price(saying: read.text)
        case .couponInvalid:
            // The price they saw had the coupon in it.
            bags.loseCoupon(forLater: false, businessId: businessId)
            await price(saying: read.text)
        case .rewardUnavailable:
            bags.setReward(false, businessId: businessId)
            await price(saying: read.text)
        case .giftCardInvalid:
            bags.setGiftCard(nil, businessId: businessId)
            await readGiftCards()
            await price(saying: read.text)
        case .giftCardBalanceChanged:
            await readGiftCards()
            await price(saying: read.text)
        case .slotUnavailable, .slotFull:
            loseTime(saying: read.text, full: failure.code == .slotFull)
        case .requestReused:
            notice = "Your bag changed while the last order was going through. Check Orders, bookings & rewards first, then try again."
        case .validation, nil:
            notice = failure.message(or: "Couldn't place your order. Please try again.")
        default:
            problem = read
            askForProof()
        }
    }
}

extension StorefrontFailure {
    /// A no that is about the order itself. "Too many tries" is said before it is looked at.
    var settlesOrder: Bool {
        isPlainNo && refusal?.status != 429
    }
}
