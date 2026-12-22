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

/// The other way round: shown only where the screen's sections are in one column, for what has a place of its own in the
/// second column (a date's field, where the month stands there).
struct SchedulingOneColumnOnly<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        if !split { content() }
    }
}

extension View {
    /// For a switch, or a line of words, over cards that go two across: on a big screen it is as wide as a phone's, over
    /// the leading column, instead of stretched over both; elsewhere it takes the width offered.
    @MainActor func overLeadingColumn() -> some View {
        frame(maxWidth: WideLayout.isBigScreen ? WideLayout.minimumColumn : .infinity, alignment: .leading)
    }

    /// A line or a paragraph of words, or a banner of them, over a page's columns (inside the page's margins, as they
    /// are): where the page is in two, as wide as the leading column, so a banner's edge stands on the column's and
    /// clear of the Duo's fold; on a big screen in one column no wider than reads well; elsewhere the width offered.
    func overColumnsReadingWidth() -> some View {
        modifier(OverColumnsReadingWidth())
    }

    /// What stands under a centered note's words (its buttons, a few rows): on a big screen a phone's width, not
    /// stretched over the page; elsewhere the width offered.
    @MainActor func centeredNoteWidth() -> some View {
        frame(maxWidth: WideLayout.isBigScreen ? WideLayout.minimumColumn : .infinity)
    }

    /// A page's bottom button (or buttons), in place of `padBottomActionWidth()`, `besideFold()` and the bar's own
    /// side `margin`: where the page above it is in two columns and the button belongs to the trailing one
    /// (`underTrailingColumn`: a form's Continue, a checkout's Pay), it sits under that column, not between the two.
    /// `pageMargin` is the side margin the page's sections have in one column, by which they split. Phones keep the
    /// full-width row.
    func dockedAction(margin: CGFloat, underTrailingColumn: Bool = false, pageMargin: CGFloat = Spacing.s4) -> some View {
        modifier(DockedAction(margin: margin, underTrailingColumn: underTrailingColumn, pageMargin: pageMargin))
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

private struct OverColumnsReadingWidth: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: maxWidth, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
    }

    private var maxWidth: CGFloat {
        guard WideLayout.isBigScreen else { return .infinity }
        let columns = dynamicTypeSize.isAccessibilitySize ? nil : WideLayout.columns(width: width, hinge: hinge)
        return columns?.leadingWidth ?? 672
    }
}

private struct DockedAction: ViewModifier {
    let margin: CGFloat
    let underTrailingColumn: Bool
    let pageMargin: CGFloat
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the bar.
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        let insets = sides
        content
            // On a big screen the buttons keep a button's width; half folded like a book, they sit beside the Duo's fold.
            .padBottomActionWidth()
            .besideFold()
            .padding(.leading, insets.leading)
            .padding(.trailing, insets.trailing)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
    }

    /// The bar's own margins, or the room beside the page's trailing column, where `WideColumns` puts it.
    private var sides: (leading: CGFloat, trailing: CGFloat) {
        guard underTrailingColumn, WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize else { return (margin, margin) }
        let side = WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize) ? WideLayout.margin(in: width) : pageMargin
        let fold = hinge.map { PlaceHinge(minX: $0.minX - side, maxX: $0.maxX - side) }
        guard let columns = WideLayout.columns(width: width - 2 * side, hinge: fold) else { return (margin, margin) }
        return (side + columns.trailingX, side)
    }
}
