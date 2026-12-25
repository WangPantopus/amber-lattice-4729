//
//  WideCardColumns.swift
//  Pantopus
//
//  The columns of a long list of small cards (people, payments) on a big
//  screen: a lazy grid's, so a list that loads as it scrolls still does.
//

import SwiftUI

/// Hands a list of cards of one height the grid columns that fit its width: as many phone-wide columns as there is room
/// for, and on the open iPhone Duo one each side of the fold. Nil where only one fits, on phones and the closed Duo, and
/// at the accessibility text sizes: the list then draws its one column.
struct WideCardColumns<Content: View>: View {
    @ViewBuilder let content: (_ columns: [GridItem]?) -> Content

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        content(columns)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
            .readableColumnWidens(from: allowed ? WideLayout.minimumScreenWidth : .infinity)
    }

    private var allowed: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    private var columns: [GridItem]? {
        guard allowed, let split = WideLayout.columns(width: width, hinge: hinge) else { return nil }
        guard hinge != nil else {
            return [GridItem(.adaptive(minimum: WideLayout.minimumColumn), spacing: WideLayout.gap)]
        }
        return [
            GridItem(.fixed(split.leadingWidth), spacing: split.trailingX - split.leadingWidth),
            GridItem(.fixed(split.trailingWidth))
        ]
    }
}
