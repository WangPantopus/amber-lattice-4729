//
//  CardLook.swift
//  Pantopus
//
//  Rows that stand in one card on a phone and the closed iPhone Duo, and in a card each on a big screen.
//

import SwiftUI

extension View {
    /// A white card with a thin line around it, or nothing: given to the rows on a big screen and to the stack that
    /// holds them elsewhere, so both draw the same views and folding the Duo keeps the place. `hairline` leaves only
    /// the inner half of the line, as New message's card always had it.
    func cardLook(_ isShown: Bool, cornerRadius: CGFloat, hairline: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: isShown ? cornerRadius : 0, style: .continuous)
        let line = isShown ? Theme.Color.appBorder : SwiftUI.Color.clear
        return background(isShown ? Theme.Color.appSurface : SwiftUI.Color.clear)
            .overlay(shape.stroke(hairline ? line : SwiftUI.Color.clear, lineWidth: 1))
            .clipShape(shape)
            .overlay(shape.stroke(hairline ? SwiftUI.Color.clear : line, lineWidth: 1))
    }
}
