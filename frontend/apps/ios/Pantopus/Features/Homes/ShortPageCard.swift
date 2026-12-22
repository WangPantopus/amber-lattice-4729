//
//  ShortPageCard.swift
//  Pantopus
//
//  A page that says one thing and asks for one decision (leave this Home, a request's status, an invitation, a
//  wizard's last step). On a phone it fills the screen as drawn. On a big screen (an iPad window, the open iPhone Duo)
//  the same few lines sat in the top corner of an empty page; there they are a card in the middle of it, off the
//  half-folded Duo's crease.
//

import SwiftUI

extension View {
    /// For the whole content of a short page's scroll view: a card in the middle of the page on a big screen, as tall
    /// as what it says; it scrolls when it is taller than the page. Phones and the closed Duo keep the page as it is.
    /// Not for content already in a sheet, which is a card itself.
    /// - Parameters:
    ///   - isOn: false keeps the page as it is everywhere.
    ///   - padding: the card's padding, where the content brings none of its own.
    ///   - pageInsets: the scroll view's own padding above the content and margin below it, so they and the card fill
    ///     the page exactly.
    func shortPageCard(isOn: Bool = true, padding: CGFloat = 0, pageInsets: CGFloat = 0) -> some View {
        modifier(ShortPageCard(isOn: isOn, padding: padding, pageInsets: pageInsets))
    }
}

private struct ShortPageCard: ViewModifier {
    let isOn: Bool
    let padding: CGFloat
    let pageInsets: CGFloat
    /// The visible page's height, which the card sits in the middle of.
    @State private var pageHeight: CGFloat = 0

    /// A phone's width and a little more: a few lines and their buttons, never a banner.
    private static let maximumWidth: CGFloat = 520

    func body(content: Content) -> some View {
        // Picked by device, which a fold doesn't change, so opening or closing the Duo keeps the page's state.
        if isOn, WideLayout.mayBeBigScreen {
            card(content)
        } else {
            content
        }
    }

    private func card(_ content: Content) -> some View {
        let isCard = WideLayout.isBigScreen
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return content
            // Its own height, as in a scroll view: centered in the page's height, a stack would cut a text short ("…").
            .fixedSize(horizontal: false, vertical: true)
            .padding(isCard ? padding : Spacing.s0)
            .background(shape.fill(isCard ? Theme.Color.appSurface : Color.clear))
            .overlay(shape.strokeBorder(isCard ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
            .frame(maxWidth: isCard ? Self.maximumWidth : .infinity)
            .padding(.horizontal, isCard ? Spacing.s4 : Spacing.s0)
            .padding(.vertical, isCard ? Spacing.s5 : Spacing.s0)
            .centeredClearOfFold(minHeight: isCard ? max(0, pageHeight - pageInsets) : 0)
            .background {
                // The visible height of the page around it (its scroll view's).
                Color.clear
                    .containerRelativeFrame(.vertical)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
                    .accessibilityHidden(true)
            }
    }
}
