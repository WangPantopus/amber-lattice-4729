//
//  ColumnWidthInSpanningBar.swift
//  Pantopus
//
//  iPad: a field in a bar that spans the window keeps its place over the
//  reading column.
//

import SwiftUI

extension View {
    /// For a field (or switch) in a screen's top bar that runs the window's width on an iPad (`topBarSpansWindow()`):
    /// it keeps the width it had in the reading column, so it stays over the content while the bar's buttons go to the
    /// window's corners. `besides`: what the bar's other items, gaps and margins take beside it in the column. Centered
    /// in the room the bar leaves it, which puts it where it was. On a screen that has the window's width it is no wider
    /// than the column. Elsewhere (a phone, a sheet) nothing changes.
    func keepsColumnWidthInSpanningBar(besides: CGFloat, alignment: Alignment = .center) -> some View {
        modifier(ColumnWidthInSpanningBar(besides: besides, alignment: alignment))
    }
}

private struct ColumnWidthInSpanningBar: ViewModifier {
    let besides: CGFloat
    let alignment: Alignment
    @Environment(\.readableColumnInsets) private var insets
    @Environment(\.readableColumnWidth) private var columnWidth

    func body(content: Content) -> some View {
        let width = width
        // By value, so a page that widens as its results come (`WideColumns` on the open Duo) keeps the field, its
        // keyboard with it.
        content
            .frame(maxWidth: width == nil ? nil : .infinity, alignment: alignment)
            .frame(maxWidth: width)
            .frame(maxWidth: width == nil ? nil : .infinity)
    }

    /// The width it had in the column; on a page that takes the window's whole width, the column's at most.
    private var width: CGFloat? {
        let inColumn = insets.leading > 0 || insets.trailing > 0
        let column = inColumn ? insets.column.width : (WideLayout.isBigScreen ? columnWidth : .infinity)
        guard column.isFinite, column > besides else { return nil }
        return column - besides
    }
}
