//
//  SchedulingWideTable.swift
//  Pantopus
//
//  A table on a big screen: what a row is about in the page's leading column, and its values in even columns across the
//  trailing one, so they can be compared from row to row and nothing stands on the open Duo's fold. It appears where
//  the window holds two phone-wide columns, by the rule every wide page has (`WideColumns`); phones, the closed Duo,
//  narrower windows and the accessibility text sizes keep the page's own stack.
//

import SwiftUI

/// Where a table's two parts go across a card as wide as the page's columns.
struct SchedulingTableColumns: Equatable {
    /// The card's own margin inside its edges.
    static let inset = Spacing.s4
    /// The widest the names' part gets where no fold keeps the two apart: past it a name would stand too far from its
    /// first value, so the values take the rest of a big window.
    private static let widestLeading: CGFloat = 440

    let leading: CGFloat
    let gap: CGFloat
    let trailing: CGFloat

    init(_ split: PlaceColumnsSplit, keepsToFold: Bool) {
        let spare = keepsToFold ? 0 : max(0, split.leadingWidth - Self.widestLeading)
        leading = split.leadingWidth - spare
        gap = max(0, split.trailingX - split.leadingWidth)
        trailing = split.trailingWidth + spare
    }
}

/// `table` where the window holds two phone-wide columns, else `stack`. Put it where the page's `WideColumns` would
/// stand, inside `wideColumnsMargins()`.
struct SchedulingWideTable<Table: View, Stack: View>: View {
    @ViewBuilder let table: (SchedulingTableColumns) -> Table
    @ViewBuilder let stack: () -> Stack
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the table: the names keep to one side of it, the values to the other.
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        VStack(spacing: Spacing.s0) {
            if allowed, let split = WideLayout.columns(width: width, hinge: hinge) {
                table(SchedulingTableColumns(split, keepsToFold: hinge != nil))
            } else {
                stack()
            }
        }
        // The room the page offers, not the rows', whose widths come from it: with no minimum of its own the table gets
        // narrower again when an iPad turns upright.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // An iPad's reading column that already holds two keeps its width. The open Duo's grows with the text, and only the
        // whole window has a column on each side of the fold.
        .readableColumnWidens(
            from: allowed && (!WideLayout.isPad || columnWidth < WideLayout.minimumScreenWidth)
                ? WideLayout.minimumScreenWidth
                : .infinity
        )
    }
}

/// One line of the table, across its card: `title` in the leading column, `values` across the trailing one.
struct SchedulingTableRow<Title: View, Values: View>: View {
    let columns: SchedulingTableColumns
    @ViewBuilder let title: () -> Title
    @ViewBuilder let values: () -> Values

    var body: some View {
        HStack(spacing: Spacing.s0) {
            title()
                .frame(width: max(0, columns.leading - SchedulingTableColumns.inset), alignment: .leading)
            HStack(spacing: Spacing.s0) { values() }
                .frame(width: max(0, columns.trailing - SchedulingTableColumns.inset), alignment: .leading)
                .padding(.leading, columns.gap)
        }
        .padding(.horizontal, SchedulingTableColumns.inset)
    }
}
