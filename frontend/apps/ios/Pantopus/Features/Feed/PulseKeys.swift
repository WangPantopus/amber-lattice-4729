//
//  PulseKeys.swift
//  Pantopus
//
//  ⌘F and ⌘N on an iPad's keyboard (`AppCommands`) for the pages of Pulse and the Moments map: ⌘F opens the page's
//  search, ⌘N starts what its + does. Offered only while the page is the one showing, so a tab left behind or a page
//  under another gives the keys up. Phones are unchanged: they offer neither. And the window a post's card opens from
//  its right-click menu, where the app can have more than one (`AppWindowLink`).
//

import SwiftUI

extension View {
    /// What ⌘F and ⌘N do while this page shows; nil leaves that key alone.
    func pageKeys(search: AppCommandAction? = nil, create: AppCommandAction? = nil) -> some View {
        modifier(PageKeys(search: search, create: create))
    }
}

private struct PageKeys: ViewModifier {
    let search: AppCommandAction?
    let create: AppCommandAction?
    @State private var isShowing = false

    func body(content: Content) -> some View {
        content
            .onAppear { isShowing = WideLayout.mayBeBigScreen }
            .onDisappear { isShowing = false }
            // Views that are there only while the page shows: a hidden page offers nothing at all, never an empty key
            // that could stand in for the showing page's.
            .background { if isShowing, let search { key.focusedSceneValue(\.appSearchCommand, search) } }
            .background { if isShowing, let create { key.focusedSceneValue(\.appNewPostCommand, create) } }
    }

    private var key: some View {
        Color.clear.frame(width: 1, height: 1).accessibilityHidden(true)
    }
}

extension PulsePostCardContent {
    /// The post in a window of its own, named by its title or whose it is.
    var windowLink: AppWindowLink {
        .post(id: id, title: title.flatMap { $0.isEmpty ? nil : $0 } ?? "\(authorName)'s post")
    }
}
