//
//  MenuSwipesAway.swift
//  Pantopus
//
//  A swipe to the left puts the side menu away (founder, 2026-12-22): the sidebar beside the tabs on an iPad, which ☰
//  brings back, and the menu that slides over them everywhere else, on every iPhone too (founder, 2026-12-23). It is the
//  Plans list's swipe (`plansListSwipesAway`): the menu follows the finger, a short swipe lets it slide back, an up-and-down
//  drag scrolls its rows as before. A tap beside the menu still closes it.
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
    /// A thumb's flick on a phone is short and not as fast as one across a big screen: 60 pt in a tenth of a second counts.
    private static let phoneFlick: CGFloat = 70

    func body(content: Content) -> some View {
        content
            .offset(x: -moved)
            .plansListSwipesAway(
                enabled: true,
                onPhones: true,
                flick: WideLayout.isBigScreen ? PlansListStow.flick : Self.phoneFlick
            ) { moved = $0 } onEnd: { completes in
                if completes {
                    putAway()
                } else {
                    withAnimation(PlansListStow.animation) { moved = 0 }
                }
            }
    }
}
