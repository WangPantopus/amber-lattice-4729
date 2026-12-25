//
//  FeedRowPointerKeys.swift
//  Pantopus
//
//  What the pointer and the arrow keys show on the feeds' rows, where the shared looks don't fit: a row whose words
//  start at its own edge, and a card with a fill of its own.
//

import SwiftUI

/// The feed's posts as the arrow keys go through them. `list` counts the lists: another filter's or area's is a new one.
struct PulseKeyedOrder: Equatable {
    let list: Int
    let ids: [String]

    /// The post that took the place of the marked `gone` (Hide, Mute, deleted), nil in a new list, where the keys start at
    /// the top. Only the mark moves: the reader is where they were.
    func place(of gone: String, in before: PulseKeyedOrder) -> String? {
        guard list == before.list, let at = before.ids.firstIndex(of: gone) else { return nil }
        return before.ids[at...].first(where: ids.contains) ?? before.ids[..<at].last(where: ids.contains)
    }
}

extension View {
    /// `pointerRowHover` for a row with no padding of its own at the sides: the tint reaches a little past the words
    /// instead of ending on them. The row keeps its place and its size.
    func pointerTextRowHover() -> some View {
        padding(.horizontal, Spacing.s2)
            .pointerRowHover(cornerRadius: Radii.md)
            .padding(.horizontal, -Spacing.s2)
    }

    /// `arrowKeyHighlight` for a card, whose own fill would hide a tint behind it: a ring inside its edge, or `outset`
    /// outside it round something without an edge of its own.
    func arrowKeyRing(_ highlighted: Bool, outset: CGFloat = 0, cornerRadius: CGFloat = Radii.lg) -> some View {
        overlay {
            if highlighted {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Theme.Color.primary600, lineWidth: 2)
                    .padding(-outset)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }
}
