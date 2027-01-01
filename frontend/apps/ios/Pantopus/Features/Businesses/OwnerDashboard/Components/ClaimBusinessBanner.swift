//
//  ClaimBusinessBanner.swift
//  Pantopus
//
//  Fast business onboarding: on an unverified business's dashboard, while
//  `business_claim` is on, a card that opens find-your-business in claim
//  mode for this page (K1 → K2 → K3).
//

import SwiftUI

struct ClaimBusinessBanner: View {
    let onVerify: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.businessBg)
                    .frame(width: 40, height: 40)
                    .overlay { Icon(.shieldCheck, size: 20, strokeWidth: 2, color: Theme.Color.business) }
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Prove this business is yours")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Find it in public records and listings, and we send a code to the phone or email they have. "
                        + "Your page shows Verified once it matches.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)
            Button { onVerify() } label: {
                Text("Verify now")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Theme.Color.business)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessOwner.claimBanner.verify")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.business.opacity(0.35), lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOwner.claimBanner")
    }
}
