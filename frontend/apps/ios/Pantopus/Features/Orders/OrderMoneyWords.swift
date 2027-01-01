//
//  OrderMoneyWords.swift
//  Pantopus
//
//  What happens to a buyer's money, in a sentence: while the order waits, and once it came to nothing (Wave D). A gift
//  card that paid all of it or a part (Phase C1) is named, since its money goes back on it and not to a bank.
//

import Foundation

enum OrderMoneyWords {
    /// Sent, and not accepted yet.
    static func held(_ order: StorefrontOrderDTO) -> String {
        if order.needsNoCard {
            return order.giftCard == nil ? "There's nothing to pay for it." : "Your gift card is used only when they accept."
        }
        guard order.giftCard != nil, let due = order.amountDueText else { return "Your card is held, and charged only when they accept." }
        return "Your card is held for \(due), and charged only when they accept. Your gift card pays the rest."
    }

    /// Asked before cancelling.
    static func ifCancelled(_ order: StorefrontOrderDTO) -> String {
        let money = if order.needsNoCard {
            order.giftCard == nil ? "Nothing has been charged." : "Your gift card gets its money back."
        } else if order.giftCard == nil {
            "The hold on your card is let go."
        } else {
            "The hold on your card is let go, and your gift card gets its part back."
        }
        return money + (order.usedReward ? " You get your reward back too." : "")
    }

    /// Declined, or nobody answered in time.
    static func letGo(_ order: StorefrontOrderDTO) -> String {
        if let ended = order.endedText { return ended }
        if order.needsNoCard { return nothingCharged(order) }
        guard order.paymentState == .released else { return cancelled(order) }
        return "The hold on your card was let go: nothing was charged." + giftCardToo(order)
    }

    /// The server's words, which its notice says too. Without them (an older server, or it couldn't look) only what is known here, and
    /// nothing of a reward: whether that is back only its punch card shows.
    static func cancelled(_ order: StorefrontOrderDTO) -> String {
        if let ended = order.endedText { return ended }
        // To be paid at the counter: no card was ever asked for.
        if order.paymentMode == .payAtPickup { return "Nothing was charged." }
        if order.needsNoCard { return nothingCharged(order) }
        let card = switch order.paymentState {
        case .refunded: "Your payment was sent back. Your bank can take a few days."
        case .partiallyRefunded: "\(order.refundedText ?? "Part") of your payment was sent back. Your bank can take a few days."
        // Charged, and none of it back yet: a refund that is still to come, or a question at the bank.
        case .paid: "Your card was charged, and nothing has come back yet. This page says when it does."
        case .released: "Nothing was charged."
        case .releasing: "The hold on your card is being let go. This page says when it's done."
        // Not confirmed yet, or a word this app doesn't know: said as it is, never as done.
        default: "Your card is still being settled. This page says when it's done."
        }
        return card + giftCardToo(order)
    }

    /// It ended, and its card isn't settled yet: worth asking about again.
    static func isSettling(_ order: StorefrontOrderDTO) -> Bool {
        let ended: Set<StorefrontOrderStatus> = [.declined, .expired, .cancelled]
        return ended.contains(order.status) && [.releasing, .paid].contains(order.paymentState)
    }

    private static func nothingCharged(_ order: StorefrontOrderDTO) -> String {
        order.giftCard == nil ? "Nothing was charged." : "Your gift card has its money back."
    }

    private static func giftCardToo(_ order: StorefrontOrderDTO) -> String {
        order.giftCard == nil ? "" : " Your gift card has its part back."
    }
}
