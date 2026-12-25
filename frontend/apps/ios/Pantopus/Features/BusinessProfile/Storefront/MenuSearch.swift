//
//  MenuSearch.swift
//  Pantopus
//
//  ⌘F on the page of a business with a long menu: the menu's search box
//  comes into view and takes the typing.
//

import SwiftUI

enum MenuSearch {
    /// The search box, as the page's scroll view knows it.
    static let mark = "storefront.searchBox"
}

extension EnvironmentValues {
    /// Brings the menu's search box into view; set by the page the menu is on.
    @Entry var scrollToMenuSearch: (@MainActor () -> Void)?
    /// Brings one thing the business sells into view, by its id, once the page has drawn it.
    @Entry var scrollToMenuItem: (@MainActor (String) -> Void)?
}

extension View {
    /// On the page's scroll view: the menu in it can bring its search box into view.
    func scrollsToMenuSearch() -> some View {
        ScrollViewReader { page in
            let scroll: @MainActor () -> Void = {
                // Below the page's round buttons and clear of its dock.
                page.scrollTo(MenuSearch.mark, anchor: UnitPoint(x: 0.5, y: 0.2))
            }
            let scrollToItem: @MainActor (String) -> Void = { id in
                Task {
                    try? await Task.sleep(for: .milliseconds(150))
                    withAnimation(.easeInOut(duration: 0.3)) { page.scrollTo(id, anchor: UnitPoint(x: 0.5, y: 0.35)) }
                }
            }
            environment(\.scrollToMenuSearch, scroll)
                .environment(\.scrollToMenuItem, scrollToItem)
        }
    }
}
