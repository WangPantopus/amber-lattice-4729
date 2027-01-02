//
//  OrderTrackerView+Words.swift
//  Pantopus
//
//  What the order page says under its headline: when it is ready, what to pay and where, and why it ended.
//

import SwiftUI

extension OrderTrackerView {
    func accepted(_ order: StorefrontOrderDTO) -> String {
        if order.scheduledPickupText != nil { return "Accepted. It will be ready at your pickup time" }
        return readyTime(order).map { "Accepted \u{00B7} ready around \($0)" } ?? "Accepted"
    }

    func readyTime(_ order: StorefrontOrderDTO) -> String? {
        StorefrontTime.date(order.readyByAt).map { StorefrontTime.clock($0) }
    }

    /// The bank sent the refund back: only the server knows where the money is, and its reason says it already.
    private func sentBack(_ order: StorefrontOrderDTO) -> String? {
        guard let refund = order.refund else { return nil }
        return order.declineReason.flatMap { $0.isEmpty ? nil : $0 } ?? refund.sentence
    }

    private func codeLater(_ order: StorefrontOrderDTO) -> String? {
        order.needsPickupCode && order.status != .ready ? "Your pickup code shows here once it's ready." : nil
    }

    func detail(_ order: StorefrontOrderDTO) -> String? {
        let card = order.paymentMode == .prepaid
        if order.isUnconfirmed {
            return "Nobody marked it as picked up, so it was closed after a day. If you didn't get it, ask \(order.business.name)."
        }
        if let delivery = order.delivery, OrderDeliveryWords.headline(order, delivery) != nil {
            return OrderDeliveryWords.detail(order, delivery)?.nilIfBlank
        }
        if let shipping = order.shipping, OrderShippingWords.headline(order, shipping) != nil {
            return OrderShippingWords.detail(order, shipping)
        }
        switch order.status {
        case .pendingPayment:
            return "This usually takes a few seconds."
        case .placed:
            return card ? OrderMoneyWords.held(order)
                : order.carSide == nil ? "You pay at the counter when you pick up." : "You pay when they bring it out."
        case .accepted, .preparing, .ready:
            // At the car everything else there is to know stands under it (`OrderCarSide`).
            if order.carSide != nil { return codeLater(order) }
            // A business that works from a home keeps its street to itself.
            let noStreet = (order.business.address ?? "").isEmpty
            let note = order.business.pickupInstructions ?? ""
            let street: String? = !noStreet ? nil
                : note.isEmpty ? "\(order.business.name) hasn't said where to pick this up. Send a message to ask."
                : "\(order.business.name) keeps its street private. If you need it, send a message to ask."
            let isPaid = card || order.paymentState == .collectedAtPickup
            return [order.business.pickupInstructions, street, isPaid ? nil : "Pay \(order.totalText) at the counter.", codeLater(order)]
                .compactMap { $0.flatMap { $0.isEmpty ? nil : $0 } }
                .joined(separator: "\n")
                .nilIfBlank
        case .declined, .expired:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return sentBack(order) ?? why + (card ? OrderMoneyWords.letGo(order) : "Nothing was charged.")
        case .cancelled:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return sentBack(order) ?? why + OrderMoneyWords.cancelled(order)
        case .completed, .noShow, .other:
            return order.receiptLine
        }
    }
}

private extension String {
    var nilIfBlank: String? {
        isEmpty ? nil : self
    }
}
