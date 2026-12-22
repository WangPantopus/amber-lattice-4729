//
//  ProfileBlockColumns.swift
//  Pantopus
//
//  The profile's blocks side by side on a window that holds two phone-wide
//  columns (an iPad, the open iPhone Duo held sideways).
//

import SwiftUI

/// The profile's blocks in two columns on a wide window, dealt in turn: the first left, the second right, the third
/// left, and so on; on the open Duo each column keeps to its own side of the fold. A block keeps its column when one
/// above it grows or shrinks (a filter, a picked month, a picture loading), and reading by position, as VoiceOver does,
/// follows the written order row by row. The blocks bring their own 16-pt sides, which make the page's margins and the
/// gap between the columns.
struct ProfileBlockColumns: Layout {
    /// Between blocks in a column, as the one-column stack has.
    let spacing: CGFloat
    /// The Duo's fold, where it runs down the page.
    var hinge: PlaceHinge?

    /// The width asked for when none is offered: two phone-wide columns (`WideLayout.minimumColumn` each, which a
    /// layout can't read off the main actor).
    private static let idealWidth: CGFloat = 720
    /// The narrowest a column gets beside the fold, sides included: an iPhone SE's width.
    private static let minimumColumn: CGFloat = 343

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? Self.idealWidth
        return CGSize(width: width, height: arrange(width: width, subviews: subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let frames = arrange(width: bounds.width, subviews: subviews).frames
        for (subview, frame) in zip(subviews, frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(width: frame.width, height: frame.height)
            )
        }
    }

    /// Each column's left edge and width: halves, or up to the fold on each side of it. The blocks' own sides reach
    /// into the fold's strip, so the cards end at its edges.
    private func columns(_ width: CGFloat) -> [(x: CGFloat, width: CGFloat)] {
        if let hinge {
            let leading = hinge.minX + Spacing.s4
            let trailing = hinge.maxX - Spacing.s4
            if leading >= Self.minimumColumn, width - trailing >= Self.minimumColumn {
                return [(0, leading), (trailing, width - trailing)]
            }
        }
        let column = (width / 2).rounded(.down)
        return [(0, column), (width - column, column)]
    }

    /// Each block's frame and the taller column's height. A block with no height (nothing to show) takes no room and
    /// no turn. One put beside the block before it (`besideBlockBefore()`) goes in the other column, as the next block
    /// would, and takes no turn, so the rest keep their columns as it comes and goes.
    private func arrange(width: CGFloat, subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        let columns = columns(width)
        var heights: [CGFloat] = [0, 0]
        var started = [false, false]
        var dealt = 0
        var frames: [CGRect] = []
        for subview in subviews {
            let side = dealt % 2
            let height = subview.sizeThatFits(ProposedViewSize(width: columns[side].width, height: nil)).height
            let top = started[side] && height > 0 ? heights[side] + spacing : heights[side]
            frames.append(CGRect(x: columns[side].x, y: top, width: columns[side].width, height: height))
            if height > 0 {
                heights[side] = top + height
                started[side] = true
                if !subview[ProfileBlockBesideKey.self] { dealt += 1 }
            }
        }
        return (frames, max(heights[0], heights[1]))
    }
}

private struct ProfileBlockBesideKey: LayoutValueKey {
    static let defaultValue = false
}

extension View {
    /// In `ProfileBlockColumns`: this goes in the column beside the block just before it, without taking a turn (the
    /// month opened from the Record chart). In one column it is the next block.
    func besideBlockBefore() -> some View {
        layoutValue(key: ProfileBlockBesideKey.self, value: true)
    }
}
