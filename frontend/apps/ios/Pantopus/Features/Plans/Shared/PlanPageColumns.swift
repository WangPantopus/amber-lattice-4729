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
    /// The widest a page's one column gets when it has nothing for a second (`PlanPageSections`): as wide as its button.
    static let oneSided: CGFloat = 560
    /// The same for a page that is a grid of cards: an iPad's reading column inside its margins.
    static let grid: CGFloat = 808
    /// The narrowest column that holds a date and its time side by side.
    static let dateColumn: CGFloat = 330
    /// The narrowest column that holds a card with the system's month to pick a day in (280 pt).
    static let monthColumn: CGFloat = 308

    /// How many columns this wide or wider fit in a page.
    static func columns(in page: CGFloat, column: CGFloat) -> Int {
        max(1, Int((page - 2 * margin + gap) / (column + gap)))
    }

    /// The narrowest page that holds this many columns at the default text size.
    static func page(holding columns: Int) -> CGFloat {
        CGFloat(columns) * (column + gap) - gap + 2 * margin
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

/// A page's sections: one under the other on a phone; on a big screen that holds two columns, each in the column it
/// names, both starting level and each on its own side of the Duo's fold. The same views either way, so folding or
/// turning keeps what is open and typed. Mark each section with `planPageSection(_:order:spacing:)`.
struct PlanPageSections<Content: View>: View {
    /// The narrowest a column gets at the default text size.
    var column = PlanPageWidth.column
    /// With nothing for a second column the page is a grid that keeps its own cards off the Duo's fold: across the open
    /// Duo, and as wide as an iPad's reading column.
    var onlyGrid = false
    @ViewBuilder let content: () -> Content
    @ScaledMetric(relativeTo: .body) private var textScale: CGFloat = 1
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = WideLayout.isBigScreen && !typeSize.isAccessibilitySize
        // Beside the fold a column is a phone's width at every text size, as `WideLayout.columnMinimum(hinge:)`.
        let minimum = hinge == nil ? column * max(1, textScale) : column
        PlaceColumnsLayout(
            splits: allowed,
            hinge: hinge,
            gap: PlanPageWidth.gap,
            minimumColumn: minimum,
            oneColumnWhenOneSided: true,
            oneSidedWidth: !onlyGrid ? PlanPageWidth.oneSided : hinge == nil ? PlanPageWidth.grid : .infinity,
            oneSidedKeepsOffFold: !onlyGrid
        ) {
            content()
        }
        .readsPlaceHinge($hinge)
        // The composer's steps stand in the reading column, too narrow for a column each side of the Duo's fold.
        .readableColumnWidens(from: allowed ? 2 * (minimum + PlanPageWidth.margin) + PlanPageWidth.gap : .infinity)
        .placeKeepsBesideFoldInOneColumn()
        .coordinateSpace(.named(PlanSectionStaysInView.page))
        // The sections' reading order stays among themselves: the bar above and the button below keep their places.
        .accessibilityElement(children: .contain)
    }
}

extension View {
    /// The column this section goes in when `PlanPageSections` lays out two, and its place in the one column.
    /// `spacing`: the gap above it, and between its parts when it has several, as in the page's stack; the first
    /// section (0) has none above. A section with nothing to show takes no room and no gap.
    /// `staysInView`: for the page's last section, beside a column that gets longer than the screen: it stays while the
    /// other one scrolls, to the page's end. `showsItsEnd`: taller than what is in view, it stays with its end there and
    /// not its top (what is typed in is at its end, over the keyboard).
    func planPageSection(
        _ column: PlaceColumn,
        order: Int,
        spacing: CGFloat = Spacing.s4,
        staysInView: Bool = false,
        showsItsEnd: Bool = false
    ) -> some View {
        let above = order == 0 ? 0 : spacing
        return PlanSectionLayout(above: above, spacing: spacing) { self }
            .modifier(PlanSectionStaysInView(stays: staysInView, above: above, showsItsEnd: showsItsEnd))
            .placeColumn(column, order: order, trimsTop: above)
    }
}

/// Moves a page's last section, or its side column, down with the scrolling, as far as the page's end: under the other
/// sections (one column) the last one ends where the page does, so it doesn't move.
struct PlanSectionStaysInView: ViewModifier {
    /// The sections' own space (`PlanPageSections`, `PlanSideColumn`).
    static let page = "planPageSections"
    let stays: Bool
    /// The gap inside the section, over its first part.
    var above: CGFloat = 0
    /// False while it stands over the rest of the page, not beside it.
    var isBeside = true
    /// Taller than the screen, it scrolls until its end shows and stays there, so all of it is reached beside a longer
    /// list.
    var showsItsEnd = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if stays, WideLayout.mayBeBigScreen {
            content
                .visualEffect { [above, isBeside, showsItsEnd] content, proxy in
                    content.offset(y: isBeside ? Self.offset(proxy, above: above, showsItsEnd: showsItsEnd) : 0)
                }
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.25), value: showsItsEnd)
        } else {
            content
        }
    }

    private nonisolated static func offset(_ proxy: GeometryProxy, above: CGFloat, showsItsEnd: Bool) -> CGFloat {
        guard let sections = proxy.bounds(of: .named(page)) else { return 0 }
        let scrolledPast = -proxy.frame(in: .scrollView(axis: .vertical)).minY - above + Spacing.s1
        var below: CGFloat = 0
        if showsItsEnd, let visible = proxy.bounds(of: .scrollView(axis: .vertical)) {
            below = max(0, proxy.size.height - above + 2 * Spacing.s1 - visible.height)
        }
        return max(0, min(scrolledPast - below, sections.maxY - proxy.size.height))
    }
}

/// A section's parts as a leading stack lays them out, with the gap above them inside.
private struct PlanSectionLayout: Layout {
    let above: CGFloat
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? PlanPageWidth.column
        guard !subviews.isEmpty else { return CGSize(width: width, height: 0) }
        let heights = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
        return CGSize(width: width, height: heights.reduce(above, +) + spacing * CGFloat(subviews.count - 1))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let proposal = ProposedViewSize(width: bounds.width, height: nil)
        var y = bounds.minY + above
        for subview in subviews {
            subview.place(at: CGPoint(x: bounds.minX, y: y), anchor: .topLeading, proposal: proposal)
            y += subview.sizeThatFits(proposal).height + spacing
        }
    }
}
