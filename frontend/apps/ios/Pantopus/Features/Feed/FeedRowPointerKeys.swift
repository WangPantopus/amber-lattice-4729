//
//  FeedRowPointerKeys.swift
//  Pantopus
//
//  What the pointer and the arrow keys show on the feeds' rows, where the shared looks don't fit: a row whose words
//  start at its own edge, and a card with a fill of its own.
//

import SwiftUI

extension View {
    /// `pointerRowHover` for a row with no padding of its own at the sides: the tint reaches a little past the words
    /// instead of ending on them. The row keeps its place and its size.
    func pointerTextRowHover() -> some View {
        padding(.horizontal, Spacing.s2)
            .pointerRowHover(cornerRadius: Radii.md)
            .padding(.horizontal, -Spacing.s2)
    }

    /// `arrowKeyHighlight` for a card, whose own fill would hide a tint behind it: a ring inside its edge.
    func arrowKeyRing(_ highlighted: Bool) -> some View {
        overlay {
            if highlighted {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.primary600, lineWidth: 2)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }
}
