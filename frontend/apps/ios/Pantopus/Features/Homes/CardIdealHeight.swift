//
//  CardIdealHeight.swift
//  Pantopus
//
//  How tall a sheet with a list or a NavigationStack is as a card in the middle of an iPad window
//  (`presentationDetentsFittingContentOnIPad`), which can't be measured from outside: a stated height that grows with
//  the text size, so a larger text doesn't scroll in a card made for the default one, or, where the form inside says how
//  tall its rows are, that height, so a form that only says what can't be done isn't a half-empty card. Phones never ask
//  for it.
//

import SwiftUI

extension View {
    /// The card's height at the default text size; a sheet with detents (phones) ignores it.
    func cardIdealHeight(_ height: CGFloat) -> some View {
        modifier(CardIdealHeight(height: height))
    }

    /// On the `Form` or `List` inside such a card's NavigationStack: the card is as tall as its rows and the bar over them.
    func tellsCardItsHeight() -> some View {
        modifier(TellsCardItsHeight())
    }
}

private extension EnvironmentValues {
    /// Where the form in a card says how tall it is; nil outside of one.
    @Entry var cardFormHeight: Binding<CGFloat>?
}

private struct CardIdealHeight: ViewModifier {
    let height: CGFloat
    /// The text size against the default one.
    @ScaledMetric private var textScale: CGFloat = 1
    /// What the form inside says; 0 until it does.
    @State private var formHeight: CGFloat = 0

    func body(content: Content) -> some View {
        // Stated, it is never smaller than designed; past 1.6 the card is about the window's height and what it holds scrolls.
        content
            .environment(\.cardFormHeight, $formHeight)
            .frame(idealHeight: formHeight > 0 ? formHeight : height * min(max(textScale, 1), 1.6))
    }
}

private struct TellsCardItsHeight: ViewModifier {
    @Environment(\.cardFormHeight) private var formHeight

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            // The bar is in the top inset. What covers the foot of the form (the keyboard) isn't counted.
            content.onScrollGeometryChange(for: CGFloat.self) { geometry in
                (geometry.contentSize.height + geometry.contentInsets.top).rounded(.up)
            } action: { _, height in
                if geometryIsReal(height) { formHeight?.wrappedValue = height }
            }
        } else {
            content
        }
    }

    /// A form reports next to nothing before its rows are laid out.
    private func geometryIsReal(_ height: CGFloat) -> Bool {
        height > 120
    }
}
