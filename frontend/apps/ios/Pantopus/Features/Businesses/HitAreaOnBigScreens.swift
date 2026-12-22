//
//  HitAreaOnBigScreens.swift
//  Pantopus
//
//  More room to tap a small button on a big screen, where an iPhone keeps the tap area it had.
//

import SwiftUI

extension View {
    /// `hitArea` on an iPad and the open iPhone Duo only, for a button that removes something or has another close by.
    /// An iPhone keeps the tap area it had. Put it on the button's label, as `hitArea`.
    @ViewBuilder
    func hitAreaOnBigScreens(horizontal: CGFloat = 0, vertical: CGFloat = 0) -> some View {
        if WideLayout.mayBeBigScreen {
            // By value, so closing the Duo changes the area and never the button.
            hitArea(
                horizontal: WideLayout.isBigScreen ? horizontal : 0,
                vertical: WideLayout.isBigScreen ? vertical : 0
            )
        } else {
            self
        }
    }
}
