//
//  StorefrontCheckoutModel+Placing.swift
//  Pantopus
//
//  Placing the order in the bag (Wave D): the order is made first, Stripe's PaymentSheet holds the card, and the server
//  asks Stripe before anything is called ordered. Split out of `StorefrontCheckoutModel`.
//

import Foundation

extension StorefrontCheckoutModel {
    /// What a yes is for: what a card and a gift card pay, and where and when it is picked up.
    private var asked: String? {
        guard let preview else { return nil }
        let card = preview.amountDueCents ?? preview.totalCents
        let gift = preview.giftCard?.applied == true ? preview.giftCard?.appliedText : nil
        let pickup = isBringing ? nil : bag?.pickup
        // Which home it is, only by its number: this is kept with the bag.
        let sent = isShipping ? "shipping" : "delivery"
        let brought = isBringing ? "\(sent) \(delivery.version) \(deliveryTime?.startAt ?? "")" : nil
        let parts: [String] = [
            "\(card)",
            "\(preview.totalCents)",
            gift ?? "",
            pickupPlaceId ?? "",
            brought ?? pickup?.startAt ?? "",
            pickup?.endAt ?? ""
        ]
        return parts.joined(separator: "|")
    }

    /// The coupon they counted on doesn't come off: the total without it needs a yes first, for just what is on screen.
    var asksForNewTotal: Bool {
        guard mode == .prepaid, !isPricing, let bag, let preview, bag.countsOnCoupon,
              preview.coupon?.applied != true, preview.fulfillment?.taxKnown != false else { return false }
        return bag.agreedTo != asked
    }

    func agreeToNewTotal() {
        guard asksForNewTotal, let asked else { return }
        bags.agree(to: asked, businessId: businessId)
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
        var wasOpen = bag.attempt != nil
        var attempt = attempt(in: bag)
        var answer: StorefrontOrderPlacedResponse
        do {
            answer = try await send(request, as: attempt)
            // The same request answers the order it made before, even one that came to nothing since: this tap is
            // then an order of its own.
            if answer.order.became != .in, answer.order.became != .open {
                // Unless that one still has their card.
                if let why = whyNot(after: answer.order) { notice = why
                    return
                }
                attempt = .init(requestId: UUID().uuidString.lowercased(), orderId: nil)
                wasOpen = false
                answer = try await send(request, as: attempt)
            }
        } catch let failure as StorefrontFailure {
            await notPlaced(failure, sentAs: attempt.requestId, wasOpen: wasOpen)
            return
        } catch {
            return
        }
        guard answer.order.became == .in || answer.order.became == .open else {
            _ = whyNot(after: answer.order)
            notice = "Couldn't start your order. Please try again."
            return
        }
        guard let payment = answer.payment else {
            // Not sent yet, with no card to ask for: it stays on file with its bag, and the same tap goes on with it (`unknownOrder`).
            if answer.order.became == .in { finish(answer.order) }
            return
        }
        // Written down by now (`send`): from here on the order can always be asked about.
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
        delivery.startOver()
        // The form is drawn again, and opens as it did the first time.
        placed = nil
    }

    /// Sends the order under this attempt's request id, written down first so a lost answer can be asked for again.
    private func send(_ body: StorefrontOrderBody, as attempt: StorefrontBag.Attempt) async throws -> StorefrontOrderPlacedResponse {
        var request = body
        request.clientRequestId = attempt.requestId
        let contents = bag?.contents
        var sent = attempt
        if sent.orderId == nil {
            let wentOut = bag?.attempt?.requestId == attempt.requestId
            sent.contents = wentOut && sent.contents != contents ? StorefrontBag.Attempt.unsure : contents
        }
        bags.setAttempt(sent, businessId: businessId)
        let answer: StorefrontOrderPlacedResponse = try await StorefrontAPI.send(
            StorefrontEndpoints.placeOrder(businessId: businessId, body: request), api: api
        )
        bags.made(answer.order.id, by: attempt.requestId, with: contents, businessId: businessId, account: owner)
        return answer
    }

    /// An order on file may have gone in: its request id goes along whatever has changed in the bag since. The server answers
    /// with that order, or says that it was another bag (`requestReused`), and never takes a second one.
    private func attempt(in bag: StorefrontBag) -> StorefrontBag.Attempt {
        bag.attempt ?? .init(requestId: UUID().uuidString.lowercased(), orderId: nil)
    }

    private func hold(_ payment: StorefrontOrderPlacedResponse.Payment, order: StorefrontOrderDTO) async {
        // The sheet's button is the one that orders.
        let sheet = checkout ?? CheckoutCoordinator(buttonLabel: "Place order \u{00B7} \(order.amountDueText ?? order.totalText)")
        let outcome = await sheet.present(PaymentIntentSheetParams(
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
        // Not known yet. Stripe tells the server itself, so the tracker shows it coming in. The bag and the order on file stay until
        // the server has said so: opened again, the bag asks.
        placed = order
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
    /// True when the server says the order is over, with the hold on the card gone. Until it has, the order stays on file.
    @discardableResult
    private func letGo(_ orderId: String, saying text: String?) async -> Bool {
        notice = text
        guard let order = await callOff(orderId) else { return false }
        if order.became == .in { finish(order) }
        return order.became == .over && order.paymentState == .released
    }

    /// The business has it: the bag it came from is done with. One that holds something else by now stays, and hears that the last
    /// order went through.
    func finish(_ order: StorefrontOrderDTO) {
        NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil)
        if owner == bags.account, let started = bag?.attempt, started.orderId == order.id {
            // One begun by an app from before this says nothing of its bag: that one may have changed since, and stays.
            guard started.contents == bag?.contents else {
                offFile(order.id)
                notice = Self.wentThrough
                return
            }
            bags.empty(businessId)
        }
        OrderLiveActivityController.shared.follow(order)
        placed = order
    }

    /// `wasOpen`: an order from before this try may have gone through.
    private func notPlaced(_ failure: StorefrontFailure, sentAs requestId: String, wasOpen: Bool) async {
        // Without a plain no it may have gone through, a fault at the server included: it stays on file (`unknownOrder`).
        guard failure.isPlainNo, let refusal = failure.refusal else {
            // The server says itself what it couldn't do, and what else there is.
            if failure.refusal?.code != nil { notice = failure.refusal?.message }
            return
        }
        if failure.code == .requestReused { return await reused(refusal.details?.orderId, sentAs: requestId) }
        await wasRefused(requestId, firstTry: !wasOpen)
        if isRefusedDelivery(refusal) { return }
        let read = StorefrontProblem.reading(
            code: refusal.code,
            message: refusal.message,
            details: refusal.details,
            cardTaken: preview?.modes.prepaid == true && mode == .payAtPickup,
            pickupTaken: preview?.modes.payAtPickup == true && mode == .prepaid,
            scheduleTaken: takesSchedule && bag?.pickup == nil
        )
        await putRight(failure, read)
    }

    private func putRight(_ failure: StorefrontFailure, _ read: StorefrontProblem) async {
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
        case .pickupTimeNeeded where bag?.pickup != nil:
            // The shop moved its batch's window meanwhile.
            loseTime(saying: read.text, full: false)
        case .validation:
            // Something of the bag isn't what it was: priced again, its line says which.
            await price(saying: failure.message(or: "Couldn't place your order. Please try again."))
        case nil:
            notice = failure.message(or: "Couldn't place your order. Please try again.")
        default:
            problem = read
            takeCar()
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
