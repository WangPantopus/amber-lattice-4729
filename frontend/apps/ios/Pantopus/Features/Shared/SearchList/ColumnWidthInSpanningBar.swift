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
    /// in the room the bar leaves it, which puts it where it was. Elsewhere (a phone, a sheet, a screen that has the
    /// window's width) nothing changes.
    func keepsColumnWidthInSpanningBar(besides: CGFloat, alignment: Alignment = .center) -> some View {
        modifier(ColumnWidthInSpanningBar(besides: besides, alignment: alignment))
    }
}

private struct ColumnWidthInSpanningBar: ViewModifier {
    let besides: CGFloat
    let alignment: Alignment
    @Environment(\.readableColumnInsets) private var insets

    func body(content: Content) -> some View {
        let width = insets.column.width - besides
        if insets.leading > 0 || insets.trailing > 0, width > 0 {
            content
                .frame(maxWidth: .infinity, alignment: alignment)
                .frame(maxWidth: width)
                .frame(maxWidth: .infinity)
        } else {
            content
        }
    }
}
