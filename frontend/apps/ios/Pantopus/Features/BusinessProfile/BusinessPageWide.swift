//
//  BusinessPageWide.swift
//  Pantopus
//
//  The top of a business's page where the page has two columns (an iPad, the open Duo): more of the cover picture, the
//  name beside the logo, and its numbers at the other end instead of a band across the window.
//

import SwiftUI

@MainActor
enum BusinessPageWide {
    /// Rating, jobs and followers, three across; narrower on a narrow page, so the name keeps room for its chips.
    static func numbersWidth(in width: CGFloat) -> CGFloat {
        min(340, (width * 0.4).rounded())
    }

    /// Nil where the page has one column: the header is a phone's.
    static func header(
        page: CGSize,
        hinge: PlaceHinge?,
        hasPicture: Bool,
        dynamicTypeSize: DynamicTypeSize
    ) -> BizBannerHeader.Wide? {
        guard WideLayout.splits(width: page.width, dynamicTypeSize: dynamicTypeSize) else { return nil }
        // The columns' own margin under it, so the name stands in line with them.
        let margin = WideLayout.margin(in: page.width)
        // On the Duo the name keeps to its side of the fold, and the numbers stand on the other.
        let pastFold = hinge.map { page.width - $0.minX } ?? 0
        return BizBannerHeader.Wide(
            bannerHeight: hasPicture ? pictureHeight(in: page) : plainHeight,
            margin: margin,
            trailingRoom: max(numbersWidth(in: page.width) + 2 * margin, pastFold)
        )
    }

    /// A banner without a picture is only colour: no taller than it needs to be under the buttons over it.
    static let plainHeight: CGFloat = 140

    /// Toward the picture's own shape (the editor crops it to 1600 by 700), no more than a quarter of the window, so
    /// what the business sells is in view under it on an iPad held sideways and on the open Duo.
    private static func pictureHeight(in page: CGSize) -> CGFloat {
        max(plainHeight, min(240, page.width * 700 / 1600, page.height / 4).rounded())
    }
}

extension View {
    /// How large the page is, the keyboard's share included: searching what a business sells doesn't lower its banner.
    func readsBusinessPageSize(_ page: Binding<CGSize>) -> some View {
        onGeometryChange(for: CGSize.self) {
            CGSize(width: $0.size.width, height: $0.size.height + $0.safeAreaInsets.bottom)
        } action: { page.wrappedValue = $0 }
    }
}
