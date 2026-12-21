//
//  CardIdealHeight.swift
//  Pantopus
//
//  How tall a sheet with a list or a NavigationStack is as a card in the middle of an iPad window
//  (`presentationDetentsFittingContentOnIPad`), which can't be measured from what it holds. It grows with the text
//  size, so a larger text doesn't scroll in a card made for the default one. Phones never ask for it.
//

import SwiftUI

extension View {
    /// The card's height at the default text size; a sheet with detents (phones) ignores it.
    func cardIdealHeight(_ height: CGFloat) -> some View {
        modifier(CardIdealHeight(height: height))
    }
}

private struct CardIdealHeight: ViewModifier {
    let height: CGFloat
    /// The text size against the default one.
    @ScaledMetric private var textScale: CGFloat = 1

    func body(content: Content) -> some View {
        // Never smaller than designed; past 1.6 the card is about the window's height and what it holds scrolls.
        content.frame(idealHeight: height * min(max(textScale, 1), 1.6))
    }
}
