//
//  AppPointer.swift
//  Pantopus
//
//  The iPad pointer (a trackpad or mouse): what it does over the app's
//  controls. Buttons, chips and icons take the pointer's highlight (the
//  pointer becomes the control's shape), cards and tiles lift a little under
//  it, list rows tint while it is over them, and a secondary click (two-finger
//  click, right click) opens a row's menu, which SwiftUI's `.contextMenu`
//  already does. There is no pointer on a phone, so phones are unchanged.
//
//  The shared button and row styles (`Core/Design`) carry these, so most
//  screens get them for free; the rest put one of these on their own
//  controls.
//

import SwiftUI

extension View {
    /// The pointer's highlight under a button, a chip, a toggle, an icon: the pointer takes the control's shape (a
    /// rounded rectangle with `cornerRadius`, or a capsule for `cornerRadius: nil`). Put it after the control's
    /// padding and background, so the shape is the whole control.
    func pointerHighlight(cornerRadius: CGFloat? = Radii.md) -> some View {
        modifier(PointerEffect(effect: .highlight, cornerRadius: cornerRadius))
    }

    /// A card or tile lifts a little under the pointer, with a soft shadow: put it after the card's background and
    /// clip shape, with the card's own corner radius.
    func pointerLift(cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(PointerEffect(effect: .lift, cornerRadius: cornerRadius))
    }

    /// A list row tints while the pointer is over it (the whole row, edge to edge of the row's frame), the way rows
    /// do in iPad apps; the pointer itself stays a dot. Put it after the row's padding and frame.
    func pointerRowHover(cornerRadius: CGFloat = 0) -> some View {
        modifier(PointerRowHover(cornerRadius: cornerRadius))
    }
}

private struct PointerEffect: ViewModifier {
    let effect: HoverEffect
    let cornerRadius: CGFloat?

    func body(content: Content) -> some View {
        if let cornerRadius {
            content
                .contentShape(.hoverEffect, RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .hoverEffect(effect)
        } else {
            content
                .contentShape(.hoverEffect, Capsule())
                .hoverEffect(effect)
        }
    }
}

private struct PointerRowHover: ViewModifier {
    let cornerRadius: CGFloat
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .background {
                if hovering {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .fill(Theme.Color.appText.opacity(0.05))
                        .accessibilityHidden(true)
                }
            }
            // Only a pointer hovers: a finger never sets this.
            .onHover { hovering = $0 }
    }
}
