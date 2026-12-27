//
//  MomentSheetSides.swift
//  Pantopus
//
//  The two sides of a Moments or Pulse sheet: a Retake's two frames, a picture and its words, what Pulse shows. They stand
//  beside each other where each half holds a small phone's line, narrower than `WideColumns` asks for: the open Duo's
//  sheet, about 651 pt over the fold, has a half for each on its own side of it. In one column there, a picture was as
//  wide as the sheet and taller than the screen. Phones, the closed Duo and a sheet on one half of a Duo folded like a
//  book keep the one column.
//

import SwiftUI

struct MomentSheetSides<Content: View>: View {
    /// The narrowest half.
    static var narrowest: CGFloat {
        288
    }

    /// Each part names its side, as in `WideColumns`: `placeColumn(.leading, order: 0)`.
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.readableColumnWidth) private var columnWidth

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let split = PlaceColumnsSplit(width: width, hinge: hinge, gap: WideLayout.gap, minimumColumn: Self.narrowest)
        PlaceColumnsLayout(
            splits: allowed,
            hinge: hinge,
            gap: WideLayout.gap,
            minimumColumn: Self.narrowest,
            // A side with nothing in it: one column no wider than a page's, off the crease, as `WideColumns` has it.
            oneColumnWhenOneSided: true,
            oneSidedWidth: columnWidth - 2 * Spacing.s4,
            oneSidedMargins: 2 * Spacing.s4,
            oneSidedKeepsOffFold: true
        ) {
            content()
        }
        .modifier(PlaceSectionsReadTogether())
        .environment(\.wideColumnsSplit, allowed && split != nil)
        .environment(\.placeColumnsSplit, allowed && split != nil)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: WideLayout.columnsWidenFrom(columnWidth: columnWidth, dynamicTypeSize: dynamicTypeSize))
    }
}

extension WideLayout {
    /// A sheet this wide, a phone's margins in it, holds two of `MomentSheetSides`' halves.
    @MainActor static func sheetSplits(width: CGFloat, dynamicTypeSize: DynamicTypeSize) -> Bool {
        isBigScreen && !dynamicTypeSize.isAccessibilitySize
            && width >= 2 * MomentSheetSides<EmptyView>.narrowest + gap + 2 * Spacing.s4
    }
}
