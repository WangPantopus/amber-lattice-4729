//
//  BusinessOrdersViewModel+Refund.swift
//  Pantopus
//
//  Money back from the shop (Wave D; contract 14, section 8). One that answers a customer's request names it, and goes through
//  only while that request is open.
//

import SwiftUI

extension BusinessOrdersViewModel {
    func refund(_ order: BusinessOrderDTO, _ attempt: BusinessRefundAttempt) async -> BusinessRefundOutcome {
        guard begins(order.id) else { return .refused("This order is being changed. Try again in a moment.") }
        defer { ends(order.id) }
        let isRetry = BusinessRefundAttempts.waiting(order.id) == attempt
        // Kept before it goes: the app may close before the answer comes.
        BusinessRefundAttempts.keep(attempt, orderId: order.id)
        let body = BusinessOrderRefundBody(
            amountCents: attempt.cents, note: attempt.note, clientRequestId: attempt.requestId, askId: attempt.askId
        )
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.refund(businessId: businessId, orderId: order.id, body: body), api: api
            )
            BusinessRefundAttempts.forget(order.id)
            put(answer.order)
            // A refund that all went back onto the gift card reaches no bank, also on an order a card paid part of.
            let toBank = !answer.order.needsNoCard && answer.refund?.isAllOnGiftCard != true
            toast = ToastMessage(text: toBank ? "Refund sent. The customer's bank can take a few days." : "Refund sent.", kind: .success)
            return .done
        } catch {
            let refusal = (error as? StorefrontFailure)?.refusal
            // "Somebody is refunding this right now" may be the first try of this very refund, still on its way.
            let isNo = refusal.map { $0.status < 500 && !(isRetry && $0.code == "REFUND_IN_PROGRESS") } ?? false
            if isNo { BusinessRefundAttempts.forget(order.id) }
            if let now = await read(order.id) { put(now) }
            if let confirm = refusal?.confirm { return .gone(confirm) }
            guard let refusal, isNo else { return .unsure }
            return .refused(refusal.message ?? "Couldn't refund this order. Try again.")
        }
    }
}
