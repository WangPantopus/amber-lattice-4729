//
//  CardOfRows.swift
//  Pantopus
//
//  A sheet with a short list or a short form in it: on an iPad a card as tall
//  as what it holds, in place of a whole page with a few rows at its top.
//

import SwiftUI

extension View {
    /// For a sheet whose list or form sits in a `NavigationStack`, which has no height of its own: in a regular-width
    /// iPad window a card as tall as its `rows` and the `rest` around them (the bar, headers, a search field), grown with
    /// the text size and never taller than the window, where it scrolls. Elsewhere the whole-height sheet it had.
    func presentationFitsRowsOnIPad(_ rows: Int, rowHeight: CGFloat, rest: CGFloat) -> some View {
        modifier(CardOfRows(height: CGFloat(rows) * rowHeight + rest))
    }
}

private struct CardOfRows: ViewModifier {
    let height: CGFloat
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

    func body(content: Content) -> some View {
        content
            .frame(idealHeight: height * scale)
            .presentationDetentsFittingContentOnIPad([.large])
    }
}
