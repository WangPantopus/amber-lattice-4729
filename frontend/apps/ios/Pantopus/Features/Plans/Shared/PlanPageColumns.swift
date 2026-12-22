//
//  PlanPageColumns.swift
//  Pantopus
//
//  A plan's own pages in columns on a big screen (the big screens build,
//  founder 2026-12-20: "not the same as iPhone simply"). Beside its plan on an
//  iPad, or over it on the open iPhone Duo held upright, a page is wider than a
//  phone: its cards and rows go in as many equal columns as fit. On a phone, on
//  the closed Duo, in a room for one column and at the accessibility text sizes
//  each page is the one stack it was.
//

import SwiftUI

/// The columns of a plan's page.
enum PlanPageWidth {
    /// The narrowest column at the default text size. An iPad's room beside the plan (650 pt and up) and the open Duo
    /// upright (669 pt) hold two inside the page's margins.
    static let column: CGFloat = 300
    /// Between two columns.
    static let gap = Spacing.s4
    /// The page's margin each side.
    static let margin = Spacing.s4

    /// How many columns this wide or wider fit in a page.
    static func columns(in page: CGFloat, column: CGFloat) -> Int {
        max(1, Int((page - 2 * margin + gap) / (column + gap)))
    }

    /// The columns for this many cards or rows on a page that holds `columns`: no empty column beside a few, and never
    /// one card across a page for two.
    static func columns(_ columns: Int, for count: Int) -> Int {
        min(columns, max(2, count))
    }
}

extension View {
    /// Keeps `columns` at how many columns of cards or rows this page holds; always 1 on a phone. Put it on the page
    /// itself, outside its side margins.
    func readsPlanPageColumns(_ columns: Binding<Int>) -> some View {
        modifier(PlanPageColumnsReader(columns: columns))
    }
}

private struct PlanPageColumnsReader: ViewModifier {
    @Binding var columns: Int
    @State private var width: CGFloat = 0
    /// Grows with larger text, so a column keeps about the same number of words.
    @ScaledMetric(relativeTo: .body) private var column = PlanPageWidth.column
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        content
            .frame(minWidth: 0, maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .onChange(of: fitting, initial: true) { _, fitting in columns = fitting }
    }

    private var fitting: Int {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize else { return 1 }
        return PlanPageWidth.columns(in: width, column: max(column, PlanPageWidth.column))
    }
}

/// Cards or rows in equal columns, read across and then down, each line as tall as its tallest one; in one column, the
/// stack they were. The same views either way, so folding or turning keeps them.
struct PlanGridLayout: Layout {
    let columns: Int
    /// Between the lines.
    var spacing: CGFloat = 0
    /// Between the columns.
    var gap = PlanPageWidth.gap

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? PlanPageWidth.column
        let heights = lineHeights(subviews, column: columnWidth(in: width))
        return CGSize(width: width, height: heights.reduce(0, +) + spacing * CGFloat(max(0, heights.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let column = columnWidth(in: bounds.width)
        let count = max(1, columns)
        var y = bounds.minY
        for (line, height) in lineHeights(subviews, column: column).enumerated() {
            for index in (line * count)..<min((line + 1) * count, subviews.count) {
                subviews[index].place(
                    at: CGPoint(x: bounds.minX + CGFloat(index - line * count) * (column + gap), y: y),
                    anchor: .topLeading,
                    // One column asks each for its own height, as a stack in a scroll view does; side by side, a card
                    // may fill its line.
                    proposal: ProposedViewSize(width: column, height: count == 1 ? nil : height)
                )
            }
            y += height + spacing
        }
    }

    private func columnWidth(in width: CGFloat) -> CGFloat {
        let count = CGFloat(max(1, columns))
        return max(0, (width - gap * (count - 1)) / count)
    }

    private func lineHeights(_ subviews: Subviews, column: CGFloat) -> [CGFloat] {
        let count = max(1, columns)
        return stride(from: 0, to: subviews.count, by: count).map { start in
            subviews[start..<min(start + count, subviews.count)]
                .map { $0.sizeThatFits(ProposedViewSize(width: column, height: nil)).height }
                .max() ?? 0
        }
    }
}
