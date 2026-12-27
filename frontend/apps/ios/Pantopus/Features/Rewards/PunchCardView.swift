//
//  PunchCardView.swift
//  Pantopus
//
//  A business's punch card (Phase C1), drawn the same on its page, in Rewards and where its team sets it up: what it
//  gives, how far this person is, and a reward that is ready.
//

import SwiftUI

@MainActor
struct PunchCardView: View {
    let card: LoyaltySummaryDTO
    /// Where this person stands; nil draws an empty card (the team, the setup's preview).
    var progress: LoyaltyProgress?
    /// The business it is from, where the screen doesn't say.
    var businessName: String?

    /// Up to this many stamps are drawn one by one.
    private static let mostDots = 15

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.ribbon, size: 20, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    if let businessName {
                        Text(businessName)
                            .scaledFont(12.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Text(card.title)
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(offer)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            // What can be used now comes before what is still to earn.
            if let ready {
                HStack(spacing: Spacing.s2) {
                    Icon(.gift, size: 15, color: Theme.Color.success)
                    Text(ready)
                        .scaledFont(13.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.success)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityIdentifier("punchCard.ready")
            }
            if card.kind == .stamps, card.target <= Self.mostDots { dots } else { bar }
            if let text = progress?.text {
                Text(text)
                    .scaledFont(13, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.35), lineWidth: 1)
        )
        .opacity(card.isActive ? 1 : 0.6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("punchCard")
    }

    /// "9 orders = $5.00 off. Card orders of $5.00 or more count."
    private var offer: String {
        let target = card.targetText ?? (card.kind == .stamps ? "\(card.target) orders" : BusinessMoneyFormat.money(card.target) + " spent")
        let least = card.minOrderText.map { " Card orders of \($0) or more count." } ?? ""
        return "\(target) = \(card.rewardText).\(least)"
    }

    private var ready: String? {
        guard let count = progress?.rewards, count > 0 else { return nil }
        guard card.isActive else { return "\(count == 1 ? "A reward waits" : "\(count) rewards wait") until they turn this card back on" }
        return count == 1 ? "A reward is ready: \(card.rewardText)" : "\(count) rewards are ready: \(card.rewardText) each"
    }

    private var done: Int {
        min(max(progress?.value ?? 0, 0), card.target)
    }

    private var dots: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 24, maximum: 24), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            ForEach(0..<card.target, id: \.self) { index in
                ZStack {
                    Circle().fill(index < done ? Theme.Color.businessSolid : Theme.Color.appSurface)
                    Circle().stroke(index < done ? Color.clear : Theme.Color.business.opacity(0.45), lineWidth: 1.5)
                    if index < done {
                        Icon(.check, size: 12, strokeWidth: 3, color: Theme.Color.appTextInverse)
                    } else if index == card.target - 1 {
                        Icon(.gift, size: 12, color: Theme.Color.business)
                    }
                }
                .frame(width: 24, height: 24)
            }
        }
        .accessibilityHidden(true)
    }

    private var bar: some View {
        GeometryReader { space in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.Color.appSurface)
                Capsule()
                    .fill(Theme.Color.businessSolid)
                    .frame(width: space.size.width * CGFloat(done) / CGFloat(card.target))
            }
        }
        .frame(height: 8)
        .overlay(Capsule().stroke(Theme.Color.business.opacity(0.3), lineWidth: 1))
        .accessibilityHidden(true)
    }
}
