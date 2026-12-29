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
        if order.needsNoCard { return nothingCharged(order) + rewardToo(order) }
        guard order.paymentState == .released else { return cancelled(order) }
        return "The hold on your card was let go: nothing was charged." + giftCardToo(order) + rewardToo(order)
    }

    static func cancelled(_ order: StorefrontOrderDTO) -> String {
        if order.needsNoCard { return nothingCharged(order) + rewardToo(order) }
        let card = switch order.paymentState {
        case .refunded, .partiallyRefunded: "Your payment was sent back. Your bank can take a few days."
        case .paid: "Your payment is being sent back."
        case .released: "Nothing was charged."
        // Not confirmed yet, or a word this app doesn't know: said as it is, never as done.
        default: "Your card is still being settled. This page says when it's done."
        }
        return card + giftCardToo(order) + rewardToo(order)
    }

    private static func nothingCharged(_ order: StorefrontOrderDTO) -> String {
        order.giftCard == nil ? "Nothing was charged." : "Your gift card has its money back."
    }

    private static func giftCardToo(_ order: StorefrontOrderDTO) -> String {
        order.giftCard == nil ? "" : " Your gift card has its part back."
    }

    private static func rewardToo(_ order: StorefrontOrderDTO) -> String {
        order.usedReward ? " Your reward is ready to use again." : ""
    }
}
