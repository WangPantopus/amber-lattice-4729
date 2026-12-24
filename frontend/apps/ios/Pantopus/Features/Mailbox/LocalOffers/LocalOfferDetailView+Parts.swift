//
//  LocalOfferDetailView+Parts.swift
//  Pantopus
//
//  The offer page's small pieces: the ticket's stub, the redeemed line, the quiet actions and the banners.
//

import SwiftUI

extension LocalOfferDetailView {
    func stubLabel(_ offer: LocalOfferDTO) -> String {
        if offer.isRedeemed { return "Redeemed" }
        if offer.isExpired { return "Expired" }
        return offer.creative.isCoupon ? "Single use" : "Local mail"
    }

    /// "Redeemed at Brass Owl Bakery · Saved $6.13".
    func redeemedLine(_ offer: LocalOfferDTO) -> String {
        var line = "Redeemed at \(offer.business.name)"
        if let cents = offer.redemption?.discountAppliedCents, cents > 0 {
            line += " \u{00B7} Saved \(CounterPayViewModel.dollars(cents))"
        }
        return line
    }

    /// "25% OFF" on a button reads "25% off".
    static func spoken(_ pill: String) -> String {
        pill.lowercased()
    }

    func quietAction(
        icon: PantopusIcon,
        title: String,
        identifier: String,
        enabled: Bool = true,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            VStack(spacing: Spacing.s1) {
                Icon(icon, size: 18, color: enabled ? Theme.Color.primaryInk : Theme.Color.success)
                Text(title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(enabled ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .padding(.horizontal, Spacing.s1)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(identifier)
    }

    func banner(icon: PantopusIcon, text: String, ink: Color, fill: Color) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(icon, size: 18, color: ink)
            Text(text)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}
