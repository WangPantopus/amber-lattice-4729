//
//  ListingComposeOptions.swift
//  Pantopus
//
//  The Snap & Sell wizard's choices (category, condition, pricing,
//  fulfillment, place): a bordered card each with its circle, label and line.
//  One under the other on a phone; on an iPad and the open iPhone Duo two
//  across, each pair equally tall.
//

import SwiftUI

/// A step's choices. Fill it with `ListingOptionRow`s.
struct ListingOptions<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        FittingColumns(minimum: 216, spacing: Spacing.s2, equalHeights: true) { content }
    }
}

struct ListingOptionRow: View {
    let label: String
    let subtitle: String
    let isSelected: Bool
    let identifier: String
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .stroke(
                            isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                            lineWidth: 2
                        )
                        .frame(width: 22, height: 22)
                    if isSelected {
                        Circle().fill(Theme.Color.primary600).frame(width: 12, height: 12)
                    }
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(label)
                        .tracking(PantopusTextStyle.body.tracking)
                        .scaledFont(PantopusTextStyle.body.size)
                        .foregroundStyle(Theme.Color.appText)
                    Text(subtitle)
                        .tracking(PantopusTextStyle.caption.tracking)
                        .scaledFont(PantopusTextStyle.caption.size)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            // As tall as the card beside it.
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: isSelected ? 2 : 1
                    )
            )
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }
}
