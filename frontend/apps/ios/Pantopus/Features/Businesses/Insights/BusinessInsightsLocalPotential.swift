//
//  BusinessInsightsLocalPotential.swift
//  Pantopus
//
//  Local verified-home potential (Wave F, spec §4.3 and §5.2 card 6): how many verified homes are around the
//  business, only ever in the server's banded words ("425+ verified homes", "Growing nearby"), for 1, 3 or 5 miles
//  (3 and 5 for a home-based business), the local asks in its categories, and the Wave E Digital Mailbox card. The app
//  never computes or prints a count of its own here.
//

import SwiftUI

@MainActor
struct BizInsightsLocalPotentialCard: View {
    let potential: BusinessLocalPotentialDTO?
    @Binding var radiusMiles: Int?
    /// Opens Wave E's mailer; nil (this build has none) keeps the card's "Coming soon".
    var onSendMailer: (@MainActor () -> Void)?

    var body: some View {
        BizInsightsCard(
            title: "Verified homes nearby",
            caption: "Rounded down into ranges, never single homes.",
            identifier: "insights.card.localPotential"
        ) {
            if let potential, let radius = potential.radius(chosen: radiusMiles) {
                if potential.radii.count > 1 { radiusSwitch(potential) }
                band(radius)
                if let demand = potential.categoryDemand30d, let words = demand.display, !words.isEmpty {
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        Icon(.messageSquare, size: 14, color: Theme.Color.business)
                            .padding(.top, 2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(words)
                                .scaledFont(13.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text("Asks nearby in your categories, last 30 days")
                                .scaledFont(12.5)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("insights.localPotential.demand")
                }
                if potential.isHomeBased {
                    Text("Measured from your general area, never your home address.")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let mail = potential.mailCta { mailCard(mail) }
            } else if potential != nil {
                // The server measures from the business's place on the map; there isn't one yet (as on Android).
                Text("Add your business's location to see the verified homes near it.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("insights.localPotential.noPlace")
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }

    private func radiusSwitch(_ potential: BusinessLocalPotentialDTO) -> some View {
        let current = potential.radius(chosen: radiusMiles)?.radiusMiles
        return HStack(spacing: Spacing.s2) {
            ForEach(potential.radii) { option in
                let isOn = option.radiusMiles == current
                Button { radiusMiles = option.radiusMiles } label: {
                    Text("\(option.radiusMiles) mi")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                        .padding(.horizontal, Spacing.s3)
                        .frame(minHeight: 36)
                        .background(isOn ? Theme.Color.businessSolid : Theme.Color.appSurface)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(isOn ? Theme.Color.businessSolid : Theme.Color.appBorderStrong, lineWidth: 1))
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Within \(option.radiusMiles) \(option.radiusMiles == 1 ? "mile" : "miles")")
                .accessibilityAddTraits(isOn ? .isSelected : [])
                .accessibilityIdentifier("insights.localPotential.radius.\(option.radiusMiles)")
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    private func band(_ radius: BusinessLocalPotentialDTO.Radius) -> some View {
        let miles = radius.radiusMiles == 1 ? "1 mile" : "\(radius.radiusMiles) miles"
        return VStack(alignment: .leading, spacing: 2) {
            Text(radius.display)
                .scaledFont(22, weight: .bold)
                .tracking(-0.3)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text(radius.tier == "forming"
                ? "Within \(miles). A number shows once enough homes here are verified, so no household can be singled out."
                : "Within \(miles)")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("insights.localPotential.band")
    }

    private func mailCard(_ mail: BusinessLocalPotentialDTO.MailCTA) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.mailbox, size: 16, color: Theme.Color.business)
                Text("Digital Mailbox campaigns")
                    .scaledFont(12, weight: .bold)
                    .tracking(0.3)
                    .foregroundStyle(Theme.Color.business)
            }
            if let headline = mail.headline {
                Text(headline)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let subcopy = mail.subcopy {
                Text(subcopy)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text("Mailers and coupons reach verified homes that haven't turned local offers off. "
                + "This never changes your Pulse or map ranking.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if mail.available {
                // Only for a member who may open Mail & Offers.
                if let onSendMailer {
                    BizInsightsCardButton(
                        title: "Send a Digital Mailer",
                        icon: .send,
                        identifier: "insights.sendMailer",
                        action: onSendMailer
                    )
                }
            } else {
                Text("Coming soon")
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s1)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(Capsule())
                    .accessibilityIdentifier("insights.mailComingSoon")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg.opacity(0.6))
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.25), lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.mailCard")
    }
}
