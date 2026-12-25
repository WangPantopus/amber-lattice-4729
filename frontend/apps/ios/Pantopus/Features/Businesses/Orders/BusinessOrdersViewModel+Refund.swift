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
        guard BusinessRefundAttempts.begin(attempt, orderId: order.id) else { return .unsure }
        defer { BusinessRefundAttempts.end(order.id) }
        if isRetry {
            // It may never have arrived, and somebody else may have refunded since: then sending it would pay twice.
            guard let now = await read(order.id) else { return .unsure }
            put(now)
            if now.refundedCents > attempt.refundedBefore {
                BusinessRefundAttempts.forget(attempt, orderId: order.id)
                return .refused(Self.refundedSince(now, attempt))
            }
        }
        let body = BusinessOrderRefundBody(
            amountCents: attempt.cents, note: attempt.note, clientRequestId: attempt.requestId, askId: attempt.askId
        )
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.refund(businessId: businessId, orderId: order.id, body: body), api: api
            )
            BusinessRefundAttempts.forget(attempt, orderId: order.id)
            put(answer.order)
            // A refund that all went back onto the gift card reaches no bank, also on an order a card paid part of.
            let toBank = !answer.order.needsNoCard && answer.refund?.isAllOnGiftCard != true
            toast = ToastMessage(text: toBank ? "Refund sent. The customer's bank can take a few days." : "Refund sent.", kind: .success)
            return .done
        } catch {
            let refusal = (error as? StorefrontFailure)?.refusal
            let isSettled = refusal.map { Self.settles($0, isRetry: isRetry) } ?? false
            if isSettled { BusinessRefundAttempts.forget(attempt, orderId: order.id) }
            if let now = await read(order.id) { put(now) }
            guard let refusal, isSettled else { return .unsure }
            if let confirm = refusal.confirm { return .gone(confirm) }
            return .refused(refusal.message ?? "Couldn't refund this order. Try again.")
        }
    }

    /// Whether this no says that the refund wasn't made. To a first try nearly every one does. To a second it says so only when
    /// it is about this very refund: any other says nothing about the first, which may have gone through.
    private static func settles(_ refusal: StorefrontFailure.Refusal, isRetry: Bool) -> Bool {
        guard refusal.status < 500, let code = refusal.code?.lowercased() else { return !isRetry && refusal.status < 500 }
        if ["refund_reconciliation_required", "refund_save_pending", "refund_pending"].contains(code) { return false }
        guard isRetry else { return true }
        return [
            "refund_failed", "ask_gone", "already_answered", "cant_refund", "refund_window_closed", "refund_needs_pantopus", "validation",
            "not_refundable", "partial_unavailable"
        ].contains(code)
    }

    private static func refundedSince(_ now: BusinessOrderDTO, _ attempt: BusinessRefundAttempt) -> String {
        let since = BusinessMoneyFormat.money(now.refundedCents - attempt.refundedBefore)
        return "\(since) of this order has been refunded since you tried \(attempt.amount), by you or your team. Nothing more was sent now."
    }
}
