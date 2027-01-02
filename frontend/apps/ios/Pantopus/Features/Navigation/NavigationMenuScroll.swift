//
//  NavigationMenuScroll.swift
//  Pantopus
//
//  The side menu's rows. While there are more below, they fade out at the bottom, so that it is plain the menu goes on (as on
//  the web). Two more rows came in on December 27, 2026, and "More" was out of sight before.
//

import SwiftUI

struct NavigationMenuScroll<Content: View>: View {
    /// The empty room after the last row: once only that is left, there is nothing more to see.
    let spaceAtEnd: CGFloat
    @ViewBuilder let content: () -> Content
    @State private var hasMoreBelow = false

    var body: some View {
        let spaceAtEnd = spaceAtEnd
        ScrollView {
            content()
                .onGeometryChange(for: Bool.self) { proxy in
                    guard let seen = proxy.bounds(of: .scrollView) else { return false }
                    return seen.maxY < proxy.size.height - spaceAtEnd - 4
                } action: { hasMoreBelow = $0 }
        }
        .overlay(alignment: .bottom) {
            LinearGradient(
                colors: [Theme.Color.appSurface.opacity(0), Theme.Color.appSurface],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: Spacing.s16)
            .opacity(hasMoreBelow ? 1 : 0)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}
