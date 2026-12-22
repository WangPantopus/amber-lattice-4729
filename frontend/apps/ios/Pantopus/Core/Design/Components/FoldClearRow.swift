//
//  FoldClearRow.swift
//  Pantopus
//
//  Two of a page's bars (its search and its chips, its chips and its sort) in one row on a big screen, where a phone has
//  them under each other: five bars over a list would take half of an open iPhone Duo's height. Held sideways, the Duo's
//  fold is the gap between the two.
//

import SwiftUI

/// The page measures the room its bars get, once for all of them, and says whether they share rows (`FoldClearRowRoom`). One layout
/// in both cases, so chips keep where they were scrolled and a field its cursor through a turn, a fold or a resize.
struct FoldClearRow<Leading: View, Trailing: View>: View {
    let inRow: Bool
    /// The Duo's fold where it runs down the bars, read by the page.
    let hinge: PlaceHinge?
    /// The first bar's widest; nil for as wide as there is room.
    var widestLeading: CGFloat?
    /// The second bar is as wide as its content, at the end of the row.
    var hugsTrailing = false
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        let fold = inRow ? hinge : nil
        let layout = inRow
            ? AnyLayout(HStackLayout(alignment: .center, spacing: fold.map { $0.maxX - $0.minX } ?? Spacing.s0))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s0))
        layout {
            leading()
                .frame(width: fold?.minX)
                .frame(maxWidth: inRow && fold == nil ? widestLeading : nil)
            trailing()
                .fixedSize(horizontal: hugsTrailing && inRow && fold == nil, vertical: false)
        }
    }
}

/// Whether a page's bars share rows in the room they are offered.
enum FoldClearRowRoom {
    /// The narrowest screen with two bars in a row: the open Duo held upright (669 pt) has them.
    static let minimumWidth: CGFloat = 640
    /// The widest a search field gets in one.
    static let widestSearch: CGFloat = 520

    @MainActor
    static func fits(width: CGFloat, dynamicTypeSize: DynamicTypeSize) -> Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && width >= minimumWidth
    }
}
