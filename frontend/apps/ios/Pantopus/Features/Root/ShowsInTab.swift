//
//  ShowsInTab.swift
//  Pantopus
//
//  When a screen really shows. Back from a chat that Today opened takes the chat off Messages' stack and goes to Today in one
//  step: the chat underneath then "appears" in a tab nobody looks at. It would listen, hold back its banners and call new
//  messages read, so it waits until its tab is the one on the screen.
//

import SwiftUI

extension View {
    /// `onShow` as the screen comes on in the tab that is showing, or as its tab comes back over it; `onLeave` once after
    /// each. `work` runs meanwhile, as a `.task` does.
    func whileShowing(
        onShow: @escaping @MainActor () -> Void,
        onLeave: @escaping @MainActor () -> Void,
        work: @escaping @MainActor () async -> Void
    ) -> some View {
        modifier(ShowsInTab(onShow: onShow, onLeave: onLeave, work: work))
    }
}

private struct ShowsInTab: ViewModifier {
    let onShow: @MainActor () -> Void
    let onLeave: @MainActor () -> Void
    let work: @MainActor () async -> Void
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.hostedTab) private var hostedTab
    @State private var hasAppeared = false
    @State private var isShowing = false

    /// Outside the drawn tabs nothing hides it.
    private var tabShows: Bool {
        guard let rootTabs, let hostedTab else { return true }
        return rootTabs.selected == hostedTab
    }

    func body(content: Content) -> some View {
        content
            .task(id: isShowing) { if isShowing { await work() } }
            .onAppear {
                hasAppeared = true
                if tabShows { show(true) }
            }
            .onDisappear {
                hasAppeared = false
                show(false)
            }
            // Only the way in. A screen leaves by disappearing: one in a sheet over its tab stays when a link changes the tab
            // underneath.
            .onChange(of: tabShows) { _, shows in if shows, hasAppeared { show(true) } }
    }

    private func show(_ shows: Bool) {
        guard shows != isShowing else { return }
        isShowing = shows
        if shows { onShow() } else { onLeave() }
    }
}
