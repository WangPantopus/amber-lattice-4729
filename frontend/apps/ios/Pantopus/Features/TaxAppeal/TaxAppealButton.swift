//
//  TaxAppealButton.swift
//  Pantopus
//
//  The way into Tax appeal on Place and its Money page: a button people see at once (founder, 2026-12-26).
//

import SwiftUI

/// The names its buttons carry, as the server's page has them (`backend/services/taxAppeal.js`).
enum TaxAppealWords {
    static let title = "Tax appeal"
    static let tagline = "See if you could save on your property tax"
}

extension NavigationDrawerItem {
    /// The side menu's row, the last of DO.
    static let taxAppeal = NavigationDrawerItem(
        slug: "tax-appeal", icon: .scale, label: TaxAppealWords.title, isActive: false, destination: .taxAppeal
    )

    /// What the row is for, on a line under its name.
    var hint: String? {
        destination == .taxAppeal ? TaxAppealWords.tagline : nil
    }
}

struct TaxAppealButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(.scale, size: 22, strokeWidth: 2, color: Theme.Color.appTextInverse)
                    .frame(width: 44, height: 44)
                    .background(Theme.Color.home, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(TaxAppealWords.title)
                        .font(.system(size: 16.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(TaxAppealWords.tagline)
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 18, strokeWidth: 2.4, color: Theme.Color.home)
            }
            .padding(Spacing.s4)
            .background(Theme.Color.homeBg, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.home.opacity(0.3), lineWidth: 1))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("place.taxAppeal")
    }
}
