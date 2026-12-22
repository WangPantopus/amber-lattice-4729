//
//  MailCardGrid.swift
//  Pantopus
//
//  Cards of mail side by side on a big screen: as many across as fit in an
//  iPad window, and as many on each side of the open iPhone Duo's fold.
//

import SwiftUI

/// Cards in a grid, as many across as fit at `minimum` wide on a big screen. Where the open iPhone Duo's fold runs down
/// the grid, as many lie on each side of it as fit on the narrower one, so no card lies across the fold. Phones and the
/// closed Duo have `phone` equal columns.
struct MailCardGrid<Content: View>: View {
    var phone = 1
    var minimum: CGFloat = 340
    /// Between the columns, and between the rows unless `rowSpacing` says another.
    var spacing: CGFloat = Spacing.s3
    var rowSpacing: CGFloat?
    var alignment: Alignment = .top
    /// One under another whatever the room (mail at the largest text sizes).
    var oneAcross = false
    @ViewBuilder let content: () -> Content

    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        let grid = LazyVGrid(
            columns: MailPadLayout.cardColumns(
                in: width,
                hinge: hinge,
                phone: phone,
                minimum: minimum,
                spacing: spacing,
                alignment: alignment,
                oneAcross: oneAcross
            ),
            alignment: .leading,
            spacing: rowSpacing ?? spacing,
            content: content
        )
        if WideLayout.mayBeBigScreen {
            grid
                // The room the grid is offered, not what its columns take of it.
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .readsPlaceHinge($hinge)
        } else {
            grid
        }
    }
}

extension MailPadLayout {
    /// `MailCardGrid`'s columns in a list `width` wide, `hinge` being the Duo's fold in that list's coordinates.
    @MainActor
    static func cardColumns(
        in width: CGFloat,
        hinge: PlaceHinge?,
        phone: Int = 1,
        minimum: CGFloat,
        spacing: CGFloat,
        alignment: Alignment = .top,
        oneAcross: Bool = false
    ) -> [GridItem] {
        if oneAcross { return [GridItem(.flexible(), alignment: alignment)] }
        func across(_ room: CGFloat) -> Int {
            max(0, Int((room + spacing) / (minimum + spacing)))
        }
        guard WideLayout.isBigScreen, let hinge, min(across(hinge.minX), across(width - hinge.maxX)) > 0 else {
            return WideLayout.gridColumns(phone: phone, minimum: minimum, spacing: spacing, alignment: alignment)
        }
        let each = min(across(hinge.minX), across(width - hinge.maxX))
        let leading = (hinge.minX - CGFloat(each - 1) * spacing) / CGFloat(each)
        return (1...each).map { column in
            // The last one before the fold keeps clear of it.
            GridItem(.fixed(leading), spacing: column == each ? hinge.maxX - hinge.minX : spacing, alignment: alignment)
        } + Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: alignment), count: each)
    }
}

extension View {
    /// A page of mail in the reading column: where the open iPhone Duo's fold runs down that column, the page takes the
    /// screen's width, so its cards (`MailCardGrid`) have room on both sides of the fold. An iPad's column stays as it
    /// is. Put it on the whole page, not on a list that comes and goes, so nothing moves while the page reads.
    func mailWidensAtFold() -> some View {
        modifier(MailWidensAtFold())
    }
}

private struct MailWidensAtFold: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        content
            .readsPlaceHinge($hinge)
            .readableColumnWidens(
                from: hinge != nil && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
            )
    }
}
