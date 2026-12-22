//
//  FoldClearGrid.swift
//  Pantopus
//
//  A page of cards on a big screen: as many across as the window holds, and on the open iPhone Duo held sideways the same
//  cards in columns of their own each side of the fold, so none of them lies on the crease. Phones and the closed Duo keep
//  their fixed count.
//

import SwiftUI

/// A lazy grid of cards that keeps clear of the Duo's fold. Its page asks for the window's width itself
/// (`readableColumnWidens(from:)`) when it wants more than the reading column.
struct FoldClearGrid<Content: View>: View {
    /// How many across on phones, on the closed Duo and at the accessibility text sizes; a big screen never has fewer.
    let phone: Int
    /// A card's narrowest width on a big screen.
    let minimum: CGFloat
    let spacing: CGFloat
    var rowSpacing: CGFloat?
    var alignment: Alignment = .top
    @ViewBuilder let content: () -> Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the cards (held sideways, flat or half folded).
    @State private var hinge: PlaceHinge?

    var body: some View {
        LazyVGrid(columns: columns, spacing: rowSpacing ?? spacing, content: content)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
    }

    private var columns: [GridItem] {
        guard WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize, width > 0 else { return equal(phone) }
        if let hinge, let sides = PlaceColumnsSplit(width: width, hinge: hinge, gap: spacing, minimumColumn: minimum) {
            // The fold is the space between the two sides.
            return fixed(in: sides.leadingWidth, then: sides.trailingX - sides.leadingWidth)
                + fixed(in: sides.trailingWidth, then: spacing)
        }
        return equal(max(phone, across(width)))
    }

    /// How many cards fit across `room`.
    private func across(_ room: CGFloat) -> Int {
        max(1, Int((room + spacing) / (minimum + spacing)))
    }

    private func equal(_ count: Int) -> [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: alignment), count: max(1, count))
    }

    /// The columns on one side of the fold, with `gap` after the last of them.
    private func fixed(in room: CGFloat, then gap: CGFloat) -> [GridItem] {
        let count = across(room)
        let card = ((room - CGFloat(count - 1) * spacing) / CGFloat(count)).rounded(.down)
        return (1...count).map { GridItem(.fixed(card), spacing: $0 == count ? gap : spacing, alignment: alignment) }
    }
}
