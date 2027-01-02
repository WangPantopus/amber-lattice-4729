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
        let body = BusinessOrderRefundBody(
            amountCents: attempt.cents,
            note: attempt.note,
            clientRequestId: attempt.requestId,
            askId: attempt.askId,
            expectedRefundedCents: attempt.refundedBefore,
            giveRewardBack: attempt.givesRewardBack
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
            // Who was faster, and how much of it.
            if let line = refusal.refundedSince { return .over("\(line) Nothing went back this time.") }
            let words = refusal.message ?? "Couldn't refund this order. Try again."
            return Self.isOver(refusal) ? .over(words) : .refused(words)
        }
    }

    /// Whether the same refund would be refused again, whatever the amount.
    private static func isOver(_ refusal: StorefrontFailure.Refusal) -> Bool {
        [
            "refund_state_changed", "ask_gone", "already_answered", "cant_refund", "refund_window_closed", "refund_needs_pantopus",
            "not_refundable", "disputed", "refunded"
        ].contains(refusal.code?.lowercased())
    }

    /// Whether this no says that the refund wasn't made. To a first try nearly every one does. To a second it says so only when
    /// it is about this very refund (the server looks for that one before it looks at the payment): any other says nothing
    /// about the first, which may have gone through.
    private static func settles(_ refusal: StorefrontFailure.Refusal, isRetry: Bool) -> Bool {
        guard refusal.status < 500, let code = refusal.code?.lowercased() else { return !isRetry && refusal.status < 500 }
        if ["refund_reconciliation_required", "refund_save_pending", "refund_pending"].contains(code) { return false }
        guard isRetry else { return true }
        return [
            "refund_failed", "refund_state_changed", "ask_gone", "already_answered", "cant_refund", "refund_window_closed",
            "refund_needs_pantopus", "validation", "not_refundable", "partial_unavailable", "disputed", "refunded"
        ].contains(code)
    }
}

// MARK: - Refunds asked for

extension BusinessOrdersViewModel {
    /// All of them at once, up to a hundred. One that was just answered stays until the next read, saying what was answered.
    func loadRefundAsks() async {
        do {
            let answer: BusinessOrdersResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.businessOrders(businessId: businessId, status: BusinessOrdersTab.refundAsks.rawValue), api: api
            )
            refundAsks = answer.orders
            refundAsksFailed = false
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            refundAsksFailed = refundAsks == nil
        }
    }

    /// A line on Business Home or on Today about several of them opened the orders.
    func showWantedAsks() {
        let wanted = BusinessRefundAsksWanted.shared
        guard wanted.businessId == businessId.lowercased(), state == .loaded else { return }
        let list = wanted.tab
        wanted.tab = .refundAsks
        wanted.businessId = nil
        tab = list
    }
}

/// Whose "Refunds asked for" (or "Returns") was asked to open: `pantopus://businesses/:id/orders?status=refund_asks`. The orders take it as
/// soon as they are there, or at once where they are open already.
@Observable
@MainActor
final class BusinessRefundAsksWanted {
    static let shared = BusinessRefundAsksWanted()

    var businessId: String?
    /// Which of the lists read apart.
    var tab: BusinessOrdersTab = .refundAsks

    private init() {}
}
