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
    /// For a screen whose `WideColumns` come and go (a list that can be empty under its Active / Archived switch). The
    /// open Duo's reading column is narrower than two columns and takes the window's width only while they are there;
    /// with this it keeps that width without them, so the switch stays where it is. An iPad's column holds two already.
    @MainActor func keepsWideColumnsWidth() -> some View {
        modifier(KeepsWideColumnsWidth())
    }

    /// For a switch, or a line of words, over cards that go two across: on a big screen it is as wide as a phone's, over
    /// the leading column, instead of stretched over both; elsewhere it takes the width offered.
    @MainActor func overLeadingColumn() -> some View {
        frame(maxWidth: WideLayout.isBigScreen ? WideLayout.minimumColumn : .infinity, alignment: .leading)
    }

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

private struct KeepsWideColumnsWidth: ViewModifier {
    @Environment(\.readableColumnWidth) private var columnWidth
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        // The rule `WideColumns` asks by.
        let asks = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            && columnWidth < WideLayout.minimumScreenWidth
        content.readableColumnWidens(from: asks ? WideLayout.minimumScreenWidth : .infinity)
    }
}
