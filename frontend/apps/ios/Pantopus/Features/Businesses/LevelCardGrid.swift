//
//  LevelCardGrid.swift
//  Pantopus
//
//  Cards of different heights (a review with its reply, an item with its stock, a search result) side by side on a
//  big screen.
//

import SwiftUI

/// Cards in rows that start level, each as tall as its words: as many across as fit, and on the open iPhone Duo one
/// each side of the fold (`WideCardColumns`). Where one fits, and on the closed Duo, they are one column in the same
/// grid, so what is typed in a card stays through a fold, a turn or a resize. Other iPhones get a plain stack.
struct LevelCardGrid<Cards: View>: View {
    /// The narrowest a card gets; nil for a phone's width. With less, two are side by side in a narrow window too.
    var minimum: CGFloat?
    /// Between two cards in one column: the phone's.
    let phoneSpacing: CGFloat
    @ViewBuilder let cards: () -> Cards
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if WideLayout.mayBeBigScreen {
            WideCardColumns { columns in
                LazyVGrid(
                    columns: level(columns),
                    alignment: .leading,
                    spacing: columns == nil ? phoneSpacing : Spacing.s3
                ) { cards() }
            }
        } else {
            LazyVStack(alignment: .leading, spacing: phoneSpacing) { cards() }
        }
    }

    private func level(_ columns: [GridItem]?) -> [GridItem] {
        // One each side of the fold.
        if let columns, columns.count > 1 {
            return columns.map { GridItem($0.size, spacing: $0.spacing, alignment: .top) }
        }
        let fitsMore = columns != nil || (minimum != nil && WideLayout.isBigScreen && !typeSize.isAccessibilitySize)
        let across: GridItem.Size = fitsMore ? .adaptive(minimum: minimum ?? WideLayout.minimumColumn) : .flexible()
        return [GridItem(across, spacing: WideLayout.gap, alignment: .top)]
    }
}
