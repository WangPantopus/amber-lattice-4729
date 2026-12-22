//
//  PlanSideColumn.swift
//  Pantopus
//
//  A page of a plan with a short part and a long list (the big screens build,
//  founder 2026-12-20): what the host owes an answer beside everybody who is
//  coming, the totals beside the table of checks. The short part has one of the
//  page's columns and stays in view while the list scrolls; the list has the
//  rest. In one column (a phone, always) the short part is over the list.
//

import SwiftUI

struct PlanSideColumn<Side: View, Main: View>: View {
    /// The page's columns (`readsPlanPageColumns`): the side has one, the list the others. 1: one over the other.
    let columns: Int
    var spacing: CGFloat = Spacing.s4
    @ViewBuilder let side: () -> Side
    @ViewBuilder let main: () -> Main

    var body: some View {
        PlanSideColumnLayout(columns: columns, spacing: spacing) {
            VStack(alignment: .leading, spacing: spacing) { side() }
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(PlanSectionStaysInView(stays: true, isBeside: columns > 1, showsItsEnd: true))
                .accessibilityElement(children: .contain)
            VStack(alignment: .leading, spacing: spacing) { main() }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .contain)
        }
        .coordinateSpace(.named(PlanSectionStaysInView.page))
    }
}

/// Two parts, beside each other or one over the other. A part with nothing in it takes no room and no gap.
private struct PlanSideColumnLayout: Layout {
    let columns: Int
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? PlanPageWidth.column
        let frames = frames(in: width, subviews)
        return CGSize(width: width, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(in: bounds.width, subviews)) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: nil)
            )
        }
    }

    private func frames(in width: CGFloat, _ subviews: Subviews) -> [CGRect] {
        let gap = PlanPageWidth.gap
        let side = columns > 1 ? max(0, (width - gap * CGFloat(columns - 1)) / CGFloat(columns)) : width
        var frames: [CGRect] = []
        for subview in subviews {
            let isMain = !frames.isEmpty
            let own = columns > 1 && isMain ? width - side - gap : side
            let height = subview.sizeThatFits(ProposedViewSize(width: own, height: nil)).height
            let above = frames.last?.maxY ?? 0
            let origin = !isMain ? .zero
                : columns > 1 ? CGPoint(x: side + gap, y: 0)
                : CGPoint(x: 0, y: above > 0 && height > 0 ? above + spacing : above)
            frames.append(CGRect(origin: origin, size: CGSize(width: own, height: height)))
        }
        return frames
    }
}
