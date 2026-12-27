//
//  MyBusinessesPage.swift
//  Pantopus
//
//  How wide "My businesses" is on a big screen, by how many businesses there are.
//

import SwiftUI

/// The page is as wide as its cards: one a row on every iPhone and at the largest text; on a big screen one card keeps a
/// form's width in the middle, two stand side by side, and from three on they take the window. On the open Duo held sideways
/// they always do, so none of them lies on the fold.
struct MyBusinessesPage: ViewModifier {
    static let narrowestCard: CGFloat = 280
    private static let widestCard: CGFloat = 400

    let cards: Int
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: width)
            .frame(maxWidth: .infinity)
            .readsPlaceHinge($hinge)
            .readableColumnWidens(from: min(foldWidens, cardsWiden))
    }

    private var isWide: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    private var width: CGFloat {
        guard isWide, hinge == nil else { return .infinity }
        return cards == 1 ? 560 : CGFloat(cards) * Self.widestCard + CGFloat(cards - 1) * Spacing.s3
    }

    private var foldWidens: CGFloat {
        WideLayout.columnsWidenFrom(columnWidth: columnWidth, dynamicTypeSize: typeSize)
    }

    private var cardsWiden: CGFloat {
        isWide && cards > 2 ? WideLayout.minimumScreenWidth : .infinity
    }
}
