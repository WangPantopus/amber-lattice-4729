//
//  HolidayCardDeskLayout.swift
//  Pantopus
//
//  Where the card flow's desk (`HolidayCardWriteDesk`) puts its parts on a
//  big screen: the card's front and back side by side, and what goes with
//  them beside the two (an iPad held sideways), under the two (an iPad held
//  upright, the open iPhone Duo held upright), or, on the open Duo held
//  sideways, one side on each half with the rest under each, nothing on the
//  fold. The parts are the same views in all three, so turning the screen or
//  resizing the window keeps the note being typed and its keyboard.
//

import SwiftUI

/// The parts in their order: the front, the back, then one or two more. The one or two more go one after the other
/// beside or under the sides; on the two halves of the Duo the first goes under the front and the second under the back.
struct HolidayCardDeskLayout: Layout {
    let desk: HolidayCardWriteDesk
    /// Between the sides and the first part under them; the one after it keeps its own space above itself.
    let under: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? 2 * desk.cardWidth + HolidayCardWriteDesk.gap
        return CGSize(width: width, height: frames(of: subviews, in: width).map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(of: subviews, in: bounds.width)) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: nil)
            )
        }
    }

    private func frames(of subviews: Subviews, in width: CGFloat) -> [CGRect] {
        let side = desk.cardWidth
        let gap = HolidayCardWriteDesk.gap
        let bothSides = 2 * side + gap
        let across = bothSides + (desk.controlsBeside ? gap + HolidayCardWriteDesk.controlsWidth : 0)
        // On the two halves of the Duo the sides meet at the fold, as an open card does; elsewhere all of it is centered.
        let front = desk.fold == nil ? max(0, (width - across) / 2) : desk.beforeFront
        let back = desk.fold?.maxX ?? front + side + gap

        func frame(_ index: Int, x: CGFloat, y: CGFloat, width: CGFloat) -> CGRect {
            let height = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
            return CGRect(x: x, y: y, width: width, height: height)
        }

        guard subviews.count > 1 else { return subviews.indices.map { frame($0, x: front, y: 0, width: side) } }
        var frames = [frame(0, x: front, y: 0, width: side), frame(1, x: back, y: 0, width: side)]
        for index in subviews.indices.dropFirst(2) {
            let before = frames[index - 1]
            if desk.fold != nil {
                let above = frames[index - 2]
                frames.append(frame(index, x: above.minX, y: above.maxY + (index == 2 ? under : 0), width: side))
            } else if desk.controlsBeside {
                let y = index == 2 ? 0 : before.maxY
                frames.append(frame(index, x: front + bothSides + gap, y: y, width: HolidayCardWriteDesk.controlsWidth))
            } else {
                let y = index == 2 ? max(frames[0].maxY, frames[1].maxY) + under : before.maxY
                frames.append(frame(index, x: front, y: y, width: bothSides))
            }
        }
        return frames
    }
}
