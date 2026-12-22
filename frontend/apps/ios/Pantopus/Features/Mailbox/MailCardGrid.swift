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
    /// Never more than these side by side on a big screen: rows whose words want more than `minimum`.
    var most = Int.max
    /// Told how many lie side by side, for what goes by the cards' lines (the arrow keys, `MailCardKeys`).
    var across: Binding<Int>?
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
                most: oneAcross ? 1 : most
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
                .onChange(of: columnCount, initial: true) { _, count in across?.wrappedValue = count }
        } else {
            grid
        }
    }

    private var columnCount: Int {
        MailPadLayout.cardColumnCount(
            in: width,
            hinge: hinge,
            phone: phone,
            minimum: minimum,
            spacing: spacing,
            most: oneAcross ? 1 : most
        )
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
        most: Int = .max
    ) -> [GridItem] {
        if most == 1 { return [GridItem(.flexible(), alignment: alignment)] }
        guard let hinge, let fits = cardsEachSide(of: hinge, in: width, minimum: minimum, spacing: spacing) else {
            let fits = WideLayout.gridColumnCount(width: width, phone: phone, minimum: minimum, spacing: spacing)
            if WideLayout.isBigScreen, fits > most {
                return Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: alignment), count: most)
            }
            return WideLayout.gridColumns(phone: phone, minimum: minimum, spacing: spacing, alignment: alignment)
        }
        let each = min(fits, most / 2)
        let leading = (hinge.minX - CGFloat(each - 1) * spacing) / CGFloat(each)
        return (1...each).map { column in
            // The last one before the fold keeps clear of it.
            GridItem(.fixed(leading), spacing: column == each ? hinge.maxX - hinge.minX : spacing, alignment: alignment)
        } + Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: alignment), count: each)
    }

    /// How many columns those are.
    @MainActor
    static func cardColumnCount(
        in width: CGFloat,
        hinge: PlaceHinge?,
        phone: Int = 1,
        minimum: CGFloat,
        spacing: CGFloat,
        most: Int = .max
    ) -> Int {
        if most == 1 { return 1 }
        if let hinge, let fits = cardsEachSide(of: hinge, in: width, minimum: minimum, spacing: spacing) {
            return 2 * min(fits, most / 2)
        }
        let count = WideLayout.gridColumnCount(width: width, phone: phone, minimum: minimum, spacing: spacing)
        return WideLayout.isBigScreen ? min(count, most) : count
    }

    /// As many cards as fit on the narrower side of the open Duo's fold; nil where one side has no room for any.
    @MainActor
    private static func cardsEachSide(of hinge: PlaceHinge, in width: CGFloat, minimum: CGFloat, spacing: CGFloat) -> Int? {
        guard WideLayout.isBigScreen else { return nil }
        let side = min(hinge.minX, width - hinge.maxX)
        let each = Int((side + spacing) / (minimum + spacing))
        return each > 0 ? each : nil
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
