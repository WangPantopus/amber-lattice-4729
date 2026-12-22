//
//  PointerReach.swift
//  Pantopus
//
//  An iPad's pointer over a control with no margin of its own: the ✕ of a banner, a row whose words start at its very
//  edge. The effect reaches a little past what is drawn, and the layout stays as it was.
//

import SwiftUI

extension View {
    /// The pointer's round platter for a small icon that is a button by itself. The platter and the area that takes the
    /// click both reach `reach` past the icon on every side, so the platter never shows where a click does nothing. Put
    /// it inside the button's label. Words take `pointerHighlightsWords`.
    func pointerHighlightsIcon(reach: CGFloat = Spacing.s2) -> some View {
        padding(reach)
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.pill)
            .padding(-reach)
    }

    /// `pointerRowHover` for a row whose words start at its very edge: the tint keeps a little clear of them.
    /// `vertical` is for a row only as tall as its words; a 44 pt row has the room above and below already.
    func pointerRowHoverPastEdges(vertical: CGFloat = 0, cornerRadius: CGFloat = Radii.md) -> some View {
        padding(.horizontal, Spacing.s2)
            .padding(.vertical, vertical)
            .pointerRowHover(cornerRadius: cornerRadius)
            .padding(.vertical, -vertical)
            .padding(.horizontal, -Spacing.s2)
    }
}
