//
//  MenuSwipesAway.swift
//  Pantopus
//
//  A swipe to the left puts the side menu away (founder, 2026-12-22): the sidebar beside the tabs on an iPad, which ☰
//  brings back, and the menu that slides over them on the open iPhone Duo and in a narrow iPad window. It is the Plans
//  list's swipe (`plansListSwipesAway`): the menu follows the finger, a short swipe lets it slide back, an up-and-down drag
//  scrolls its rows as before. iPhones keep the menu they have, closed by a tap beside it.
//

import SwiftUI

extension View {
    /// On the menu, inside its transition: it follows the swipe, and `putAway` runs once it went far enough.
    func menuSwipesAway(_ putAway: @escaping @MainActor () -> Void) -> some View {
        modifier(MenuSwipesAway(putAway: putAway))
    }
}

private struct MenuSwipesAway: ViewModifier {
    let putAway: @MainActor () -> Void
    /// How far the finger has moved the menu. It leaves from there, and comes back as a new view, in its place.
    @State private var moved: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .offset(x: -moved)
            .plansListSwipesAway(enabled: true) { moved = $0 } onEnd: { completes in
                if completes {
                    putAway()
                } else {
                    withAnimation(PlansListStow.animation) { moved = 0 }
                }
            }
    }
}
