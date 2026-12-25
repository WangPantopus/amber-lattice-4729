//
//  AppPointer.swift
//  Pantopus
//
//  The iPad pointer (a trackpad or mouse): what it does over the app's
//  controls. Icons, text buttons and light chips take the pointer's highlight
//  (the pointer becomes a platter in the control's shape), small filled
//  controls and tiles lift a little under it, and list rows and cards tint
//  while it is over them, with the pointer still showing. A secondary click
//  (two-finger click, right click) opens a row's menu, which SwiftUI's
//  `.contextMenu` already does. There is no pointer on a phone, so phones are
//  unchanged.
//
//  The shared buttons and chips (`Core/Design/Components`, the filter sheets')
//  and the rows of `ListOfRowsView` carry these; each screen puts one on its
//  own controls. A disabled control gets none.
//

import SwiftUI

extension View {
    /// The pointer's highlight under a control drawn without a filled background: an icon, a text button, an outline
    /// or lightly tinted chip. The pointer becomes a platter behind the control in its shape (`Radii.pill` for a
    /// capsule). Put it after the control's padding, so the shape is the whole control, and after a `contentShape`
    /// where that padding or frame is see-through, so all of what lights takes the click. A solid-filled button would
    /// hide the platter: give it `pointerLift` instead.
    func pointerHighlight(cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(PointerEffect(effect: .highlight, cornerRadius: cornerRadius))
    }

    /// The highlight for an icon or a few words drawn without a frame of their own (a small ✕, "Void link"): the platter
    /// goes `outset` past them on every side, all of it takes the click, and the layout stays as it was. Put it in the
    /// button's label, before a `hitArea` that reaches at least as far. Phones, which have no pointer, get nothing.
    @ViewBuilder
    func pointerHighlight(outset: CGFloat) -> some View {
        if WideLayout.isPad {
            padding(outset)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
                .padding(-outset)
        } else {
            self
        }
    }

    /// All of a button's frame takes the click, on an iPad only. It stands where `contentShape(Rectangle())` would, before the
    /// look, when a tap removes or sends something or another button is close by: phones keep the tap area they had.
    @ViewBuilder
    func pointerClickArea() -> some View {
        if WideLayout.isPad {
            contentShape(Rectangle())
        } else {
            self
        }
    }

    /// A small filled control or tile (a solid button, a photo tile, an icon tile) lifts a little under the pointer,
    /// with a soft shadow, the pointer sliding under it. Put it after the control's background and clip shape, with its
    /// own corner radius. A large card with text and buttons of its own takes `pointerCardHover` instead, so the
    /// pointer stays visible over it.
    func pointerLift(cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(PointerEffect(effect: .lift, cornerRadius: cornerRadius))
    }

    /// One of a pair or a row of choices (List | Map, a timer): it lifts while it is the chosen, filled one, and takes the
    /// highlight otherwise. Only the effect changes when it is picked, never the view.
    func pointerControl(filled: Bool, cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(PointerEffect(effect: filled ? .lift : .highlight, cornerRadius: cornerRadius))
    }

    /// A list row tints while the pointer is over it (the whole row, edge to edge of the row's frame), the way rows
    /// do in iPad apps; the pointer stays a dot. The tint is laid over the row, so a row with its own background shows
    /// it too. Put it after the row's padding, frame and background.
    func pointerRowHover(cornerRadius: CGFloat = 0) -> some View {
        modifier(PointerTint(cornerRadius: cornerRadius))
    }

    /// The tint for a row whose card keeps a margin around it: it goes `outset` past the row on each side, so the row's
    /// words don't touch the tint's edge, and all of it takes the click. The layout stays as it was. Put it in the row's
    /// label. Phones, which have no pointer, get nothing.
    @ViewBuilder
    func pointerRowHover(outset: CGFloat) -> some View {
        if WideLayout.isPad {
            padding(.horizontal, outset)
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.md)
                .padding(.horizontal, -outset)
        } else {
            self
        }
    }

    /// A card (a post, a listing, a plan) tints while the pointer is over it, the pointer still showing so the card's
    /// own buttons and text stay easy to aim at. Put it after the card's background and clip shape, with its corner
    /// radius.
    func pointerCardHover(cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(PointerTint(cornerRadius: cornerRadius))
    }
}

private struct PointerEffect: ViewModifier {
    let effect: HoverEffect
    let cornerRadius: CGFloat
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        content
            .contentShape(.hoverEffect, RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .hoverEffect(effect, isEnabled: isEnabled)
    }
}

private struct PointerTint: ViewModifier {
    let cornerRadius: CGFloat
    @Environment(\.isEnabled) private var isEnabled
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .overlay {
                if hovering, isEnabled {
                    // A see-through tint of the text colour (darker in light mode, lighter in dark mode), not the
                    // opaque `appHover` fill, since it is laid over the row's content.
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .fill(Theme.Color.appText.opacity(0.05))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            // A pointer, or an Apple Pencil held just above the screen, hovers; a finger never does. A row that leaves
            // the window under the pointer (pushed away, scrolled off) may get no exit, so it forgets the hover then.
            .onHover { hovering = $0 }
            .onDisappear { hovering = false }
    }
}
