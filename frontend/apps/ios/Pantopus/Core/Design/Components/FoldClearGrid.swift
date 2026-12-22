//
//  FoldClearGrid.swift
//  Pantopus
//
//  A page of cards on a big screen: as many across as fit, and on the open iPhone Duo held sideways the cards stand in
//  columns of their own each side of the fold, so none of them lies on the crease. Phones and the closed Duo keep their
//  fixed count (`WideLayout.gridColumns` is the same without the fold, for a sheet or one side of the screen).
//

import SwiftUI

/// A lazy grid of cards that keeps clear of the Duo's fold. Where it wants more than the reading column, its page asks
/// for the window's width itself (`readableColumnWidens(from:)`).
struct FoldClearGrid<Content: View>: View {
    /// How many across on phones, on the closed Duo and at the accessibility text sizes. A big screen never has fewer,
    /// nor does a side of the Duo's fold, which is about a phone wide.
    let phone: Int
    /// A card's narrowest width on a big screen.
    let minimum: CGFloat
    let spacing: CGFloat
    var rowSpacing: CGFloat?
    var alignment: Alignment = .top
    /// Told how many cards stand across, for a section that shows whole lines only; 1 until the grid is measured.
    @ViewBuilder let content: (Int) -> Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the cards (held sideways, flat or half folded).
    @State private var hinge: PlaceHinge?

    var body: some View {
        let columns = columns
        LazyVGrid(columns: columns, alignment: .leading, spacing: rowSpacing ?? spacing) { content(columns.count) }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
    }

    private var columns: [GridItem] {
        guard WideLayout.isBigScreen else { return equal(phone) }
        let readsLarge = dynamicTypeSize.isAccessibilitySize
        if let hinge, hinge.minX >= minimum, width - hinge.maxX >= minimum {
            // The fold is the space between the two sides; the phone's count shares them where the text is large.
            let least = readsLarge ? max(1, phone / 2) : phone
            return fixed(in: hinge.minX, atLeast: least, onlyThose: readsLarge, then: hinge.maxX - hinge.minX)
                + fixed(in: width - hinge.maxX, atLeast: least, onlyThose: readsLarge, then: spacing)
        }
        if readsLarge { return equal(phone) }
        // Not measured yet: the same count, by the grid's own sum.
        guard width > 0 else { return [GridItem(.adaptive(minimum: minimum), spacing: spacing, alignment: alignment)] }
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
    private func fixed(in room: CGFloat, atLeast least: Int, onlyThose: Bool, then gap: CGFloat) -> [GridItem] {
        let count = onlyThose ? least : max(least, across(room))
        let card = ((room - CGFloat(count - 1) * spacing) / CGFloat(count)).rounded(.down)
        return (1...count).map { GridItem(.fixed(card), spacing: $0 == count ? gap : spacing, alignment: alignment) }
    }
}

extension FoldClearGrid {
    /// Every card there is, however many stand across.
    init(
        phone: Int,
        minimum: CGFloat,
        spacing: CGFloat,
        rowSpacing: CGFloat? = nil,
        alignment: Alignment = .top,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.init(phone: phone, minimum: minimum, spacing: spacing, rowSpacing: rowSpacing, alignment: alignment) { _ in content() }
    }
}
