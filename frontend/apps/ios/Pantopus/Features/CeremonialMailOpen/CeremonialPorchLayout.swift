//
//  CeremonialPorchLayout.swift
//  Pantopus
//
//  Where the parts of a ceremonial letter's porch stand on a big screen (founder, 2026-12-20: "not the same as iPhone
//  simply"): its words, the sealed envelope, who it's from, the ways to open it and the line under them. The envelope
//  is the letter's arrival, so it gets all the room the rest leaves.
//

import SwiftUI

/// Five parts, in this order: the words, the envelope, the sender, the ways to open it, the bottom line. One under the
/// other as on a phone, or the envelope on the left and the rest beside it, whichever shows the envelope larger: beside
/// in a window wider than tall, as the letter and its panel lie once it is open. Where the iPhone Duo's fold runs
/// through the porch the envelope is on one side of it and the rest on the other.
struct CeremonialPorchLayout: Layout {
    /// The Duo's fold where it runs down the porch, flat or half folded.
    let hinge: PlaceHinge?
    /// The half-folded Duo's fold where it runs across the porch.
    let crease: CGRect?
    /// A big screen; the closed Duo keeps the phone's porch, envelope and all.
    let isBig: Bool

    /// The envelope's room as a phone draws it, its glow with it.
    static let envelope = CGSize(width: 320, height: 220)
    /// How many times a phone's envelope it gets at most.
    private static let largest: CGFloat = 3
    /// The room for the words beside the envelope, and what is left between them.
    private static let wordsWidth: CGFloat = 340
    private static let gap = Spacing.s10
    /// Below the envelope, and around the group in the middle.
    private static let underEnvelope: CGFloat = 22
    private static let air = Spacing.s6

    func sizeThatFits(proposal: ProposedViewSize, subviews _: Subviews, cache _: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions(by: CGSize(width: 390, height: 700))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard subviews.count == 5 else { return }
        if let (envelope, words) = sides(of: bounds, subviews) {
            placeEnvelope(subviews[1], center: CGPoint(x: envelope.midX, y: envelope.midY), scale: scale(in: envelope.size))
            placeWords(subviews, in: words)
        } else {
            placeColumn(subviews, in: bounds)
        }
    }

    // MARK: One under the other

    /// The words, the envelope and its sender together in the middle, the ways to open it at the bottom.
    private func placeColumn(_ subviews: Subviews, in bounds: CGRect) {
        let heights = subviews.map { height(of: $0, width: bounds.width) }
        let scale = columnScale(in: bounds.size, subviews)
        let envelope = Self.envelope.height * scale
        let taken = heights[0] + envelope + Self.underEnvelope + heights[2] + heights[3] + heights[4]
        var y = bounds.minY + max(0, bounds.height - taken) / 2
        place(subviews[0], at: y, in: bounds)
        y += heights[0]
        placeEnvelope(subviews[1], center: CGPoint(x: bounds.midX, y: y + envelope / 2), scale: scale)
        y += envelope + Self.underEnvelope
        place(subviews[2], at: y, in: bounds)
        place(subviews[3], at: bounds.maxY - heights[4] - heights[3], in: bounds)
        place(subviews[4], at: bounds.maxY - heights[4], in: bounds)
    }

    /// The envelope's size where everything is in one column: what the others leave of the height.
    private func columnScale(in size: CGSize, _ subviews: Subviews) -> CGFloat {
        guard isBig else { return 1 }
        let others = [0, 2, 3, 4].map { height(of: subviews[$0], width: size.width) }.reduce(Self.underEnvelope, +)
        return scale(in: CGSize(width: size.width, height: size.height - others - 2 * Self.air))
    }

    // MARK: Beside each other

    /// The envelope's part of the porch and the words'; nil for one column.
    private func sides(of bounds: CGRect, _ subviews: Subviews) -> (envelope: CGRect, words: CGRect)? {
        guard isBig else { return nil }
        if let hinge, hinge.minX > 0, hinge.maxX < bounds.width {
            return (
                CGRect(x: bounds.minX, y: bounds.minY, width: hinge.minX, height: bounds.height),
                CGRect(x: bounds.minX + hinge.maxX, y: bounds.minY, width: bounds.width - hinge.maxX, height: bounds.height)
            )
        }
        if let crease, crease.width > crease.height, crease.minY > 0, crease.maxY < bounds.height {
            return (
                CGRect(x: bounds.minX, y: bounds.minY, width: bounds.width, height: crease.minY),
                CGRect(x: bounds.minX, y: bounds.minY + crease.maxY, width: bounds.width, height: bounds.height - crease.maxY)
            )
        }
        let left = bounds.width - Self.wordsWidth - Self.gap
        guard scale(in: CGSize(width: left, height: bounds.height)) > columnScale(in: bounds.size, subviews) else { return nil }
        return (
            CGRect(x: bounds.minX, y: bounds.minY, width: left, height: bounds.height),
            CGRect(x: bounds.maxX - Self.wordsWidth, y: bounds.minY, width: Self.wordsWidth, height: bounds.height)
        )
    }

    /// The words, the sender and the ways to open it together in the middle of their part, the line at its bottom.
    private func placeWords(_ subviews: Subviews, in part: CGRect) {
        let heights = subviews.map { height(of: $0, width: part.width) }
        let taken = heights[0] + heights[2] + Self.air + heights[3]
        var y = part.minY + max(0, part.height - heights[4] - taken) / 2
        place(subviews[0], at: y, in: part)
        y += heights[0]
        place(subviews[2], at: y, in: part)
        y += heights[2] + Self.air
        place(subviews[3], at: y, in: part)
        place(subviews[4], at: part.maxY - heights[4], in: part)
    }

    // MARK: Parts

    /// How large the envelope can be in this room, in times a phone's.
    private func scale(in room: CGSize) -> CGFloat {
        max(0.6, min(Self.largest, room.width / Self.envelope.width, room.height / Self.envelope.height))
    }

    private func height(of subview: LayoutSubview, width: CGFloat) -> CGFloat {
        subview.sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    }

    private func place(_ subview: LayoutSubview, at y: CGFloat, in part: CGRect) {
        subview.place(at: CGPoint(x: part.midX, y: y), anchor: .top, proposal: ProposedViewSize(width: part.width, height: nil))
    }

    private func placeEnvelope(_ subview: LayoutSubview, center: CGPoint, scale: CGFloat) {
        subview.place(
            at: center,
            anchor: .center,
            proposal: ProposedViewSize(width: Self.envelope.width * scale, height: Self.envelope.height * scale)
        )
    }
}
