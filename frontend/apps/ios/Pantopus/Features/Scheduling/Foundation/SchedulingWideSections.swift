//
//  SchedulingWideSections.swift
//  Pantopus
//
//  Scheduling screens of stacked cards (Insights, the invitee's steps, dashboards) lay their cards out in two columns
//  where the window holds two phone-wide columns (`WideColumns`), and in the phone's one written order everywhere
//  else. A card keeps the gap the phone's stack put above it, except where it starts a column, so the two columns
//  start level, and its alignment in the phone's stack.
//

import SwiftUI

/// Shown only where the screen's sections are in two columns; nothing in one. For the loading cards that hold the place
/// of the column a phone doesn't have, so a page doesn't go from one column to two when it arrives.
struct SchedulingSplitOnly<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        if split { content() }
    }
}

extension View {
    /// A card of a screen laid out with `WideColumns`, in place of the same card in a `VStack(alignment:spacing:)`:
    /// `spacing` above it, left out where it starts a column, in `column` when the screen has two, and placed across
    /// the column's width at `alignment`. `order` is its place in the phone's order. The first card shown has no gap
    /// above it: by default the card with order 0; a screen whose first cards come and go says which one is first.
    func schedulingSection(
        _ column: PlaceColumn,
        order: Int,
        spacing: CGFloat = Spacing.s4,
        alignment: HorizontalAlignment = .leading,
        isFirst: Bool? = nil
    ) -> some View {
        let gap = (isFirst ?? (order == 0)) ? 0 : spacing
        return frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
            .padding(.top, gap)
            .placeColumn(column, order: order, trimsTop: gap)
    }
}
