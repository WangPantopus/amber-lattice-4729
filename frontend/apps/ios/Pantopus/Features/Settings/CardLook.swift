//
//  CardLook.swift
//  Pantopus
//
//  Rows that stand in one card on a phone and the closed iPhone Duo, and in a card each on a big screen.
//

import SwiftUI

extension View {
    /// A white card with a thin line around it, or nothing: given to the rows on a big screen and to the stack that
    /// holds them elsewhere, so both draw the same views and folding the Duo keeps the place.
    func cardLook(_ isShown: Bool, cornerRadius: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: isShown ? cornerRadius : 0, style: .continuous)
        return background(isShown ? Theme.Color.appSurface : SwiftUI.Color.clear)
            .overlay(shape.stroke(isShown ? Theme.Color.appBorder : SwiftUI.Color.clear, lineWidth: 1))
            .clipShape(shape)
    }
}
