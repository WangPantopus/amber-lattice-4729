//
//  PlaceCards.swift
//  Pantopus
//
//  Composite Place cards ported 1:1 from `place-components.jsx`:
//  LockedCard (tier-gated content), DensityCard (k-anon bucket — text
//  and dots only, NEVER a number).
//

import SwiftUI

// MARK: - Locked card (`LockedCard`)

/// Tier-gated section teaser: muted tile, lock glyph, reason + sky CTA.
struct PlaceLockedCard: View {
    var icon: PantopusIcon = .home
    let title: String
    let reason: String
    let cta: String
    /// Its own card surface; off for a row inside a group's surface.
    var chrome = true
    var onTap: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 11) {
                PlaceIconTile(icon: icon, tone: .muted)
                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .kerning(-0.15)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.lock, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
            }
            .padding(.bottom, 11)
            Text(reason)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.bottom, onTap == nil ? 0 : 10)
            // No action means no button, never a dead control.
            if let onTap {
                PlaceTextButton(title: cta) { onTap() }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, chrome ? 16 : 12)
        .padding(.horizontal, chrome ? 16 : 0)
        .placeCard(chrome)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("place.locked.\(title)")
    }
}

// MARK: - Density card (`DensityCard`)

/// Block-density bucket card. Bucket text + dots only — the k-anonymity
/// rule means this card never shows a neighbor count.
struct PlaceDensityCard: View {
    let bucket: PlaceDensityBucket
    /// Server-rendered bucket label; falls back to the design copy.
    var label: String?
    /// The sky CTA under the bucket. Pass nil to hide it (dashboard cards
    /// tap through to the Block detail, so they omit the inline CTA).
    var ctaTitle: String? = "Be one of the first to verify on your block"
    /// Its own card surface; off for a row inside a group's surface.
    var chrome = true
    var onTap: (() -> Void)?

    private var dots: Int {
        switch bucket {
        case .none: 0
        case .forming: 1
        case .few: 2
        case .growing: 3
        case .unknown: 0
        }
    }

    private var fallbackLabel: String {
        switch bucket {
        case .forming: "Your block is starting to form"
        case .few: "A few verified homes nearby"
        case .growing: "Growing activity near this area"
        case .none, .unknown: "No activity shown yet"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 11) {
                PlaceIconTile(icon: .users, tone: dots == 0 ? .muted : .home)
                Text("Verified homes nearby")
                    .font(.system(size: 15, weight: .semibold))
                    .kerning(-0.15)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                // Only a card that opens something says so.
                if onTap != nil {
                    PlaceChevron()
                }
            }
            .padding(.bottom, 11)
            HStack(spacing: 10) {
                PlaceDensityDots(level: dots)
                Text(label ?? fallbackLabel)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(dots == 0 ? Theme.Color.appTextSecondary : Theme.Color.appText)
            }
            if let ctaTitle {
                Spacer().frame(height: 11)
                PlaceTextButton(title: ctaTitle) { onTap?() }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, chrome ? 16 : 12)
        .padding(.horizontal, chrome ? 16 : 0)
        .placeCard(chrome)
        // The whole card taps through (the chevron says so), as on Android.
        .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .onTapGesture { onTap?() }
        .placeCardHover(opens: onTap != nil, isCard: chrome)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(onTap == nil ? [] : .isButton)
        .accessibilityIdentifier("place.density")
    }
}

// MARK: - Previews

#Preview("Composite cards") {
    ScrollView {
        VStack(spacing: Spacing.s3) {
            PlaceLockedCard(
                icon: .sun,
                title: "Daily conditions",
                reason: "Create a free account to see weather, air quality, and alerts for this address every day.",
                cta: "Create account"
            ) {}
            PlaceDensityCard(bucket: .few)
            PlaceDensityCard(bucket: .none)
        }
        .padding(Spacing.s4)
    }
    .background(Theme.Color.appBg)
}
