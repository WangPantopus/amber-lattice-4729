//
//  StorefrontCheckoutModel+Placing.swift
//  Pantopus
//
//  Placing the order in the bag (Wave D): the order is made first, Stripe's PaymentSheet holds the card, and the server
//  asks Stripe before anything is called ordered. Split out of `StorefrontCheckoutModel`.
//

import Foundation

extension StorefrontCheckoutModel {
    func place() async {
        guard canPlace, let preview, var request = body(tipCents: preview.tipCents), let bag else { return }
        isPlacing = true
        notice = nil
        defer { isPlacing = false }
        let note = bag.note.trimmingCharacters(in: .whitespacesAndNewlines)
        request.customerNote = note.isEmpty ? nil : note
        request.expectedTotalCents = preview.totalCents
        if preview.giftCard?.applied == true { request.expectedDueCents = preview.amountDueCents }
        let attempt = attempt(for: request, in: bag)
        request.clientRequestId = attempt.requestId
        bags.setAttempt(attempt, businessId: businessId)
        let answer: StorefrontOrderPlacedResponse
        do {
            answer = try await StorefrontAPI.send(StorefrontEndpoints.placeOrder(businessId: businessId, body: request), api: api)
        } catch let failure as StorefrontFailure {
            await notPlaced(failure)
            return
        } catch {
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

    func finish(_ order: StorefrontOrderDTO) {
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
            pickupTaken: preview?.modes.payAtPickup == true && mode == .prepaid,
            scheduleTaken: takesSchedule && bag?.pickup == nil
        )
        switch failure.code {
        case .priceChanged:
            await price(saying: read.text)
        case .couponInvalid:
            bags.setCoupon(nil, businessId: businessId)
            await price(saying: read.text)
        case .rewardUnavailable:
            bags.setReward(false, businessId: businessId)
            await price(saying: read.text)
        case .giftCardInvalid:
            bags.setGiftCard(nil, businessId: businessId)
            await price(saying: read.text)
        case .giftCardBalanceChanged:
            await price(saying: read.text)
        case .slotUnavailable, .slotFull:
            loseTime(saying: read.text)
        case .requestReused:
            notice = "Your bag changed while the last order was going through. Check My orders first, then try again."
        case .validation, nil:
            notice = failure.message(or: "Couldn't place your order. Please try again.")
        default:
            problem = read
            askForProof()
        }
    }
}
