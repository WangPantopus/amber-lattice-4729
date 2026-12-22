//
//  FittingColumns.swift
//  Pantopus
//
//  A few fields or choices that stand one under the other on a phone and side by side on an iPad and the open iPhone
//  Duo, where there is room for them (a sheet's form, a wizard's step). For a page of sections use `WideColumns`, for a
//  form `FormShell`, for many tiles `WideLayout.gridColumns`.
//
//  One layout in every case, so a field keeps its text and its cursor through a turn, a fold or a resize; and not a
//  lazy one, so a sheet sized to its content measures all of it.
//
//  It doesn't know the Duo's fold. Two columns in a sheet, which stands in the middle of the open Duo, have their gap on
//  it; three across, or a box that isn't in the middle, would put a card on the crease.
//

import SwiftUI

/// Its content row by row, in the written order, in as many equal columns as fit at `minimum` wide, `most` at most. One
/// column, exactly a leading-aligned `VStack`, on phones, the closed Duo and at the accessibility text sizes.
struct FittingColumns<Content: View>: View {
    private let minimum: CGFloat
    private let most: Int
    private let spacing: CGFloat
    private let columnSpacing: CGFloat
    private let equalHeights: Bool
    private let content: Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// - Parameters:
    ///   - minimum: the narrowest a column still reads well.
    ///   - spacing: between the rows, as the stack's.
    ///   - columnSpacing: between the columns; the rows' spacing unless it is given.
    ///   - equalHeights: offers each view its row's height, for bordered cards that fill it
    ///     (`.frame(maxHeight: .infinity, alignment: .top)` before the card's background).
    init(
        minimum: CGFloat,
        most: Int = 2,
        spacing: CGFloat,
        columnSpacing: CGFloat? = nil,
        equalHeights: Bool = false,
        @ViewBuilder content: () -> Content
    ) {
        self.minimum = minimum
        self.most = most
        self.spacing = spacing
        self.columnSpacing = columnSpacing ?? spacing
        self.equalHeights = equalHeights
        self.content = content()
    }

    var body: some View {
        FittingColumnsLayout(
            minimum: minimum,
            most: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? most : 1,
            spacing: spacing,
            columnSpacing: columnSpacing,
            equalHeights: equalHeights
        ) { content }
    }
}

private struct FittingColumnsLayout: Layout {
    let minimum: CGFloat
    let most: Int
    let spacing: CGFloat
    let columnSpacing: CGFloat
    let equalHeights: Bool

    private struct Rows {
        let across: Int
        let column: CGFloat
        let heights: [CGFloat]
    }

    private func rows(_ subviews: Subviews, width: CGFloat) -> Rows {
        // Held to `most` before it becomes a whole number, which a width without end can't.
        let fitting = width.isFinite ? Int(min(CGFloat(most), (width + columnSpacing) / (minimum + columnSpacing))) : 1
        let across = max(1, min(fitting, subviews.count))
        let column = max(0, (width - columnSpacing * CGFloat(across - 1)) / CGFloat(across))
        let heights = stride(from: 0, to: subviews.count, by: across).map { start in
            subviews[start..<min(start + across, subviews.count)]
                .map { $0.sizeThatFits(ProposedViewSize(width: column, height: nil)).height }
                .max() ?? 0
        }
        return Rows(across: across, column: column, heights: heights)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        // Asked for its own width, a stack takes its widest view's.
        let width = proposal.width ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        let heights = rows(subviews, width: width).heights
        return CGSize(width: width, height: heights.reduce(0, +) + spacing * CGFloat(max(0, heights.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let rows = rows(subviews, width: bounds.width)
        var y = bounds.minY
        for (row, height) in rows.heights.enumerated() {
            for place in 0..<rows.across where row * rows.across + place < subviews.count {
                subviews[row * rows.across + place].place(
                    at: CGPoint(x: bounds.minX + CGFloat(place) * (rows.column + columnSpacing), y: y),
                    proposal: ProposedViewSize(width: rows.column, height: equalHeights ? height : nil)
                )
            }
            y += height + spacing
        }
    }
}
