//
//  StorefrontCheckoutSheet+Rewards.swift
//  Pantopus
//
//  The business's punch card in "Your bag" (Phase C1): a reward that is ready comes off with one tap, in place of a
//  coupon, and an order that counts says how far the card is.
//

import SwiftUI

extension StorefrontCheckoutSheet {
    /// A reward to use, or the one in use; nothing while there is none.
    @ViewBuilder
    func reward(_ bag: StorefrontBag) -> some View {
        if let loyalty = model.preview?.loyalty {
            if bag.usesReward == true, model.mode == .payAtPickup {
                StorefrontNotice(icon: .gift, text: "Your reward comes off when you pay by card.")
            } else if bag.usesReward == true {
                couponRow(
                    icon: .gift,
                    title: "Reward: \(loyalty.rewardText)",
                    sub: model.preview?.discountText,
                    button: "Remove"
                ) { model.useReward(false) }
                    .accessibilityIdentifier("checkout.reward.on")
            } else if loyalty.progress.rewards > 0, model.mode == .prepaid {
                couponRow(
                    icon: .gift,
                    title: "Your reward is ready: \(loyalty.rewardText)",
                    sub: bag.coupon == nil ? "From your punch card" : "Takes the place of your coupon",
                    button: "Use it"
                ) { model.useReward(true) }
                    .accessibilityIdentifier("checkout.reward.offer")
            }
        }
    }

    /// "This order counts on your punch card: 3 of 9 orders so far."
    @ViewBuilder var punchCardLine: some View {
        if let loyalty = model.preview?.loyalty, loyalty.earns {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(.ribbon, size: 14, color: Theme.Color.business)
                    .accessibilityHidden(true)
                Text("This order counts on your punch card" + (loyalty.progress.text.map { ": \($0) so far." } ?? "."))
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("checkout.punchCard")
        }
    }
}
