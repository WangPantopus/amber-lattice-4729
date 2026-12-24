//
//  TodayAskBar.swift
//  Pantopus
//
//  The one Ask bar under the house on Today (founder, 2026-12-24): "What would make today better?" opens Ask Pantopus
//  about today. It takes the place of the four quick buttons (`TodayQuickStrip`) while `taken_care_of` is on: ordering is
//  the search button at the top, posting the +, paying the side menu's Pay & Wallet. It looks like a place to type and
//  is a button: Ask opens with its own box. At the accessibility text sizes the sparkle gives its room to the words.
//

import SwiftUI

struct TodayAskBar: View {
    var words = Self.words
    let onAsk: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    static let words = "What would make today better?"

    var body: some View {
        Button(action: onAsk) {
            HStack(spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize {
                    Icon(.sparkles, size: 20, color: Theme.Color.magicInk)
                        .accessibilityHidden(true)
                }
                Text(words)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 50)
            .background(Theme.Color.appSurface, in: shape)
            .overlay(shape.stroke(Theme.Color.magicInk.opacity(0.28), lineWidth: 1))
            .contentShape(shape)
            .pointerCardHover(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(words)
        .accessibilityHint("Opens Ask Pantopus.")
        .accessibilityIdentifier("today.askBar")
    }

    /// A pill on one line; rounded corners once the words wrap.
    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: typeSize.isAccessibilitySize ? Radii.xl : 25, style: .continuous)
    }
}

#Preview("Ask bar") {
    VStack(spacing: Spacing.s4) {
        TodayAskBar {}
        TodayAskBar {}
            .environment(\.dynamicTypeSize, .accessibility3)
    }
    .padding(Spacing.s4)
    .background(Theme.Color.appBg)
}
