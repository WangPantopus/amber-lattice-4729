//
//  PlaceSaveWall.swift
//  Pantopus
//
//  "Save this address. It opens fresh every day.", over the foot of a
//  looked-up address's facts. A phone keeps the bar it has. On a big screen
//  the facts are in two columns, and the wall follows them (the big screens
//  build): one line under them, the words under one column and the button
//  under the other, each on its own side of the Duo's fold; and where the
//  window also holds a third column, a card beside them that stays while they
//  scroll. The same button in all three, so a turn or a fold keeps it.
//

import SwiftUI

struct PlaceSaveWall: View {
    enum Place: Equatable {
        /// The bar over the foot of one column.
        case foot
        /// One line under the two columns.
        case line
        /// The card beside them.
        case beside

        /// Where it goes on a page this wide; the largest text keeps the bar.
        init(width: CGFloat, typeSize: DynamicTypeSize) {
            if typeSize.isAccessibilitySize || width < PlaceColumnsSplit.minimumScreenWidth {
                self = .foot
            } else if width < PlaceColumnsSplit.minimumScreenWidth + PlaceSaveWall.cardWidth + PlaceColumnsSplit.gap {
                self = .line
            } else {
                self = .beside
            }
        }
    }

    static let cardWidth: CGFloat = 320

    let place: Place
    let signedInEntry: Bool
    let onContinue: () -> Void
    @State private var hinge: PlaceHinge?

    var body: some View {
        PlaceSaveWallLayout(place: place, hinge: hinge) {
            Text("Save this address. It opens fresh every day.")
                .font(.system(size: 14.5, weight: .semibold))
                .multilineTextAlignment(place == .foot ? .center : .leading)
                .foregroundStyle(Theme.Color.appText)
            PrimaryButton(title: signedInEntry ? "Continue" : "Save it, free") { onContinue() }
                .accessibilityIdentifier("place.preview.continue")
            Text(signedInEntry
                ? "Saving a place does not create or verify a Home."
                : "Your preview stays on this device for up to 24 hours while you sign in.")
                .font(Theme.Font.caption).foregroundStyle(Theme.Color.appTextMuted)
        }
        .readsPlaceHinge($hinge)
        .padding(.horizontal, 16)
        .padding(.top, place == .beside ? 16 : 14)
        .padding(.bottom, place == .beside ? 16 : Spacing.s6)
        .frame(maxWidth: place == .beside ? Self.cardWidth : .infinity)
        .background { if place != .beside { Rectangle().fill(.bar).ignoresSafeArea() } }
        .overlay(alignment: .top) { if place != .beside { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) } }
        .background {
            if place == .beside {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            }
        }
        // Level with the first facts, in the page's margin.
        .padding(.top, place == .beside ? 14 : 0)
        .padding(.trailing, place == .beside ? 16 : 0)
    }
}

/// The words, the button and the line under it: one under the other, centered in the bar and leading in the card; or in
/// one line, the words over the line under the facts' first column and the button under their second.
private struct PlaceSaveWallLayout: Layout {
    let place: PlaceSaveWall.Place
    let hinge: PlaceHinge?
    static let spacing: CGFloat = 10

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        let frames = frames(subviews, width: width)
        return CGSize(width: width, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(subviews, width: bounds.width)) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(frame.size)
            )
        }
    }

    private func frames(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
        guard place == .line, subviews.count == 3, let split = PlaceColumnsSplit(width: width, hinge: hinge) else {
            var y: CGFloat = 0
            return subviews.map { subview in
                let size = subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
                defer { y += size.height + Self.spacing }
                return CGRect(origin: CGPoint(x: place == .beside ? 0 : (width - size.width) / 2, y: y), size: size)
            }
        }
        let words = subviews[0].sizeThatFits(ProposedViewSize(width: split.leadingWidth, height: nil))
        let button = subviews[1].sizeThatFits(ProposedViewSize(width: split.trailingWidth, height: nil))
        let line = subviews[2].sizeThatFits(ProposedViewSize(width: split.leadingWidth, height: nil))
        let text = words.height + 4 + line.height
        let height = max(text, button.height)
        let top = (height - text) / 2
        return [
            CGRect(origin: CGPoint(x: 0, y: top), size: words),
            CGRect(origin: CGPoint(x: split.trailingX, y: (height - button.height) / 2), size: button),
            CGRect(origin: CGPoint(x: 0, y: top + words.height + 4), size: line)
        ]
    }
}
