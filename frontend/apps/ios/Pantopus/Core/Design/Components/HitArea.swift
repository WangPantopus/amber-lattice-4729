//
//  HitArea.swift
//  Pantopus
//
//  Makes a small icon or text button easier to hit without moving anything around it.
//

import SwiftUI

public extension View {
    /// Grows the tappable area by `horizontal` and `vertical` points on each side while the layout stays as it was:
    /// the hit shape is padded out and the layout padding is taken back. Put it on a button's label (inside the
    /// `Button`), so the button's own area includes it. Icon buttons are 28 to 36 pt and bare text buttons only as tall
    /// as their text; Apple's minimum is 44 x 44 pt.
    func hitArea(horizontal: CGFloat = 0, vertical: CGFloat = 0) -> some View {
        padding(.horizontal, horizontal)
            .padding(.vertical, vertical)
            .contentShape(Rectangle())
            .padding(.horizontal, -horizontal)
            .padding(.vertical, -vertical)
    }
}

extension View {
    /// The iPad pointer's highlight for a button that is only words, or an icon and words ("Reply", "Try again"): the
    /// platter keeps a little clear of the words, and the layout stays as it was. Put it after the button's frame.
    func pointerHighlightsWords() -> some View {
        padding(.horizontal, 6)
            .pointerHighlight(cornerRadius: Radii.md)
            .padding(.horizontal, -6)
    }

    /// `pointerLift` only where a tap does something: a tile whose screen gave it no action stays flat under the
    /// pointer.
    @ViewBuilder
    func pointerLift(cornerRadius: CGFloat, when tappable: Bool) -> some View {
        if tappable { pointerLift(cornerRadius: cornerRadius) } else { self }
    }

    /// `pointerCardHover` only where a tap opens something: a picture without a link, or a message that can't be picked,
    /// stays as it is under the pointer.
    @ViewBuilder
    func pointerCardHover(cornerRadius: CGFloat, when tappable: Bool) -> some View {
        if tappable { pointerCardHover(cornerRadius: cornerRadius) } else { self }
    }

    /// `pointerRowHover(outset:)` only where a tap opens something: a line without a link stays as it is.
    @ViewBuilder
    func pointerRowHover(outset: CGFloat, when tappable: Bool) -> some View {
        if tappable { pointerRowHover(outset: outset) } else { self }
    }
}
