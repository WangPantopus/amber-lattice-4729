//
//  SchedulingCardGrid.swift
//  Pantopus
//
//  The scheduling lists of cards (services, availability schedules, packages, shared things, times to pick) on a big
//  screen: as many across as fit at a phone card's width, so a big iPad window shows more of the list instead of
//  stretching each card.
//

import SwiftUI

/// A list's cards: on a big screen as many across as fit at a phone card's width, read across row by row, and on the
/// open Duo held sideways one each side of the fold. On phones, in a narrow window and at the accessibility text sizes
/// they are one under another, as in the phone's stack.
struct SchedulingCardGrid<Content: View>: View {
    private let spacing: CGFloat
    private let gap: CGFloat
    private let fillsRow: Bool
    @ScaledMetric private var minimum: CGFloat
    private let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var hinge: PlaceHinge?

    /// `spacing`: between a card and the one under it, as in the phone's stack; `gap`: between two side by side.
    /// `minimum`: the narrowest a card gets beside another at the default text size (it grows with larger text); a
    /// phone card's width unless the cards are small ones (times). `fillsRow`: two cards share the row where three or more
    /// would fit, so there is no blank place beside them; false for small cards (times), which keep one size.
    init(
        spacing: CGFloat,
        gap: CGFloat = Spacing.s3,
        minimum: CGFloat = 340,
        fillsRow: Bool = true,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.spacing = spacing
        self.gap = gap
        self.fillsRow = fillsRow
        _minimum = ScaledMetric(wrappedValue: minimum, relativeTo: .body)
        self.content = content
    }

    var body: some View {
        if WideLayout.mayBeBigScreen {
            SchedulingCardGridLayout(
                spacing: spacing,
                gap: gap,
                minimum: minimum,
                fillsRow: fillsRow,
                splits: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize,
                hinge: hinge
            ) {
                content()
            }
            .readsPlaceHinge($hinge)
        } else {
            VStack(spacing: spacing) {
                content()
            }
        }
    }
}

extension View {
    /// For a screen of cards in a `SchedulingCardGrid`: on a big screen the reading column around it leaves it the
    /// window's width where two cards fit, the open Duo's too, whose column holds only one.
    @MainActor func cardGridScreen() -> some View {
        readableColumnWidens(from: WideLayout.isBigScreen ? WideLayout.minimumScreenWidth : .infinity)
    }

    /// Around what such a screen shows inside its margins (its switch, its words, its cards): while there is one card in
    /// all, one column in the middle of a big screen, not a card in the corner of an empty window. Pass the number under
    /// every filter, so the switch stays where it is while it is used.
    func singleCardColumn(_ isSingle: Bool) -> some View {
        modifier(SingleCardColumn(isSingle: isSingle))
    }
}

private struct SingleCardColumn: ViewModifier {
    let isSingle: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: isCentered ? 560 : .infinity)
            .frame(maxWidth: .infinity)
            .readsPlaceHinge($hinge)
    }

    /// Not while the Duo is half folded like a book: the grid keeps the card on one side of the fold then.
    private var isCentered: Bool {
        isSingle && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && hinge?.isHalfFolded != true
    }
}

/// Cards in rows from the leading edge, each row as tall as its tallest card; one column is a stack with `spacing`
/// between cards.
private struct SchedulingCardGridLayout: Layout {
    let spacing: CGFloat
    let gap: CGFloat
    let minimum: CGFloat
    let fillsRow: Bool
    /// False keeps one column at any width.
    let splits: Bool
    /// The Duo's fold where it runs down the cards.
    let hinge: PlaceHinge?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? minimum
        return CGSize(width: width, height: arrange(width: width, subviews: subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, card) in zip(subviews, arrange(width: bounds.width, subviews: subviews).cards) {
            subview.place(
                at: CGPoint(x: bounds.minX + card.minX, y: bounds.minY + card.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: card.width, height: nil)
            )
        }
    }

    /// Each column's leading edge and width: up to the fold on each side of it, or as many equal ones as fit.
    private func columns(_ width: CGFloat, cards: Int) -> [(x: CGFloat, width: CGFloat)] {
        guard splits, width.isFinite else { return [(0, width)] }
        if let hinge, let halves = PlaceColumnsSplit(width: width, hinge: hinge, gap: gap) {
            return [(0, halves.leadingWidth), (halves.trailingX, halves.trailingWidth)]
        }
        let fitting = max(1, Int((width + gap) / (minimum + gap)))
        // Never fewer than two where two fit: a lone card (under a filter) isn't stretched across the page.
        let count = fillsRow ? min(fitting, max(2, cards)) : fitting
        let card = ((width - gap * CGFloat(count - 1)) / CGFloat(count)).rounded(.down)
        return (0..<count).map { (CGFloat($0) * (card + gap), count == 1 ? width : card) }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (cards: [CGRect], height: CGFloat) {
        let columns = columns(width, cards: subviews.count)
        var cards: [CGRect] = []
        var top: CGFloat = 0
        var bottom: CGFloat = 0
        for (index, subview) in subviews.enumerated() {
            let column = columns[index % columns.count]
            if index % columns.count == 0, index > 0 { top = bottom + spacing }
            let height = subview.sizeThatFits(ProposedViewSize(width: column.width, height: nil)).height
            cards.append(CGRect(x: column.x, y: top, width: column.width, height: height))
            bottom = max(bottom, top + height)
        }
        return (cards, bottom)
    }
}
