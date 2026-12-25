//
//  RootTabKeys.swift
//  Pantopus
//
//  What a hardware keyboard's ⌘1–⌘9, ⌘F and ⌘N do in a window's tabs (the menus and the list held ⌘ shows are
//  `AppCommands`). They are offered here, above the tabs: each tab has a hosting controller of its own
//  (`RootTabContainer`), and what is offered inside one stays in the menus after the person has left it. A tab that acts
//  on its own stack takes it as a request, as it takes the side menu's.
//

import SwiftUI

/// What the Messages tab is asked for by a key, or by a search (`HubTabRoot.open(_:tabs:push:)`).
enum MessagesTabRequest: Equatable {
    case search
    case newMessage
}

/// What ⌘F and ⌘N do on a page of a tab, while it shows.
struct RootTabPageKeys: Identifiable {
    let id: UUID
    let search: AppCommandAction?
    let create: AppCommandAction?
}

extension RootTabView {
    /// `onBar` is what the bar draws, in its order, and `select` a tap on it.
    struct Keys: ViewModifier {
        let model: RootTabModel
        let onBar: [RootTab]
        let select: (RootTab) -> Void

        func body(content: Content) -> some View {
            content
                .appTabCommands(onBar.map { tab in AppTabCommand(title: tab.label) { choose(tab) } })
                .appSearchCommand(
                    pageSearch?.title ?? "Search",
                    on: pageSearch?.page,
                    perform: closingMenu(pageSearch?.perform ?? search)
                )
                .appNewPostCommand(
                    pageCreate?.title ?? (model.selected == .messages ? "New Message" : "Create or Ask…"),
                    on: pageCreate?.page,
                    perform: closingMenu(pageCreate?.perform ?? create)
                )
        }

        /// A side menu slid over the page closes first: what the key does would happen beneath it.
        private func closingMenu(_ action: (@MainActor () -> Void)?) -> (@MainActor () -> Void)? {
            guard let action else { return nil }
            return {
                model.showsNavigationMenu = false
                action()
            }
        }

        /// The page that is showing says what the key does there.
        private var pageSearch: AppCommandAction? {
            model.pageKeys.last { $0.search != nil }?.search
        }

        private var pageCreate: AppCommandAction? {
            model.pageKeys.last { $0.create != nil }?.create
        }

        /// A tap on the bar, a second one on the tab you're in too (back to its root). While a screen hides the bar (a
        /// chat, a composer) that second tap can't happen, so the key doesn't do it either.
        private func choose(_ tab: RootTab) {
            if tab == model.selected, !model.barHiders.isEmpty { return }
            model.showsNavigationMenu = false
            select(tab)
        }

        /// Messages and Mail search what is theirs. From the other tabs it is the app's search, where the side menu's
        /// Search opens it. Not in Pulse, whose pages say what ⌘F is there, nor in Business Mode, whose screens have
        /// search boxes of their own.
        private var search: (@MainActor () -> Void)? {
            let tab = model.selected
            if tab == .pulse || tab == .nearby || tab.isBusinessTab { return nil }
            return {
                switch tab {
                case .messages: model.messagesRequest = .search
                case .mail: model.pendingMailRequest = .search
                default:
                    model.pendingMenuAction = .open(.search)
                    model.selected = .place
                }
            }
        }

        /// What + does: "Create or ask", over any tab; in Messages, a new message. Business Mode has no +.
        private var create: (@MainActor () -> Void)? {
            if model.selected.isBusinessTab { return nil }
            if model.selected == .messages { return { model.messagesRequest = .newMessage } }
            return { model.showsCreateSheet = true }
        }
    }
}

// MARK: - A page's own keys

extension View {
    /// What ⌘F and ⌘N do while this page of a tab shows, in place of what the tab does; nil leaves that key alone. A
    /// page says it here, not with `appSearchCommand`, which would stay in the menus after the person has left the page.
    /// One that came up over a tab in a sheet or a cover says it too, and its keys act there. A page kept alive behind
    /// another one offers neither (`keysRest(while:)`).
    func offersKeys(search: AppCommandAction? = nil, create: AppCommandAction? = nil) -> some View {
        modifier(OffersPageKeys(search: search, create: create))
    }
}

private struct OffersPageKeys: ViewModifier {
    let search: AppCommandAction?
    let create: AppCommandAction?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.keysRest) private var keysRest
    @State private var page = Page()

    /// The page as it was last drawn: what a key does may go by the window's size or by what the page shows now.
    @MainActor
    private final class Page {
        let id = UUID()
        /// Where it is, for whether something is up over it.
        let place = KeyPlace()
        var isShowing = false
        var search: AppCommandAction?
        var create: AppCommandAction?
    }

    func body(content: Content) -> some View {
        page.search = keysRest ? nil : search
        page.create = keysRest ? nil : create
        return content
            .background { KeyPlaceProbe(place: page.place).frame(width: 1, height: 1).accessibilityHidden(true) }
            .onAppear {
                page.isShowing = true
                offer()
            }
            .onDisappear {
                page.isShowing = false
                rootTabs?.pageKeys.removeAll { $0.id == page.id }
            }
            // A key that comes, goes or is called something else while the page shows.
            .onChange(of: [page.search?.title, page.create?.title]) { if page.isShowing { offer() } }
    }

    private func offer() {
        let page = page
        let keys = RootTabPageKeys(
            id: page.id,
            search: page.search.map { AppCommandAction(title: $0.title, page: page.place) { page.search?.perform() } },
            create: page.create.map { AppCommandAction(title: $0.title, page: page.place) { page.create?.perform() } }
        )
        if let place = rootTabs?.pageKeys.firstIndex(where: { $0.id == page.id }) {
            rootTabs?.pageKeys[place] = keys
        } else {
            rootTabs?.pageKeys.append(keys)
        }
    }
}

// MARK: - Messages

extension View {
    /// Messages' stack takes the keys: 🔍 and the compose button of its list. `path` is the stack.
    func takesMessagesKeys(_ path: Binding<RouteStack<InboxRoute>>, sideBySide: Bool) -> some View {
        modifier(TakesMessagesKeys(path: path, sideBySide: sideBySide))
    }
}

private struct TakesMessagesKeys: ViewModifier {
    @Binding var path: RouteStack<InboxRoute>
    let sideBySide: Bool
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    func body(content: Content) -> some View {
        // Also as Messages first shows: a search for "new message" asks before it was ever opened.
        content.onChange(of: rootTabs?.messagesRequest, initial: true) { _, request in
            guard let request else { return }
            rootTabs?.messagesRequest = nil
            switch request {
            case .search where path.routes.last != .search: path.openSearch(sideBySide: sideBySide)
            case .newMessage where path.routes.last != .compose: path.open(.compose, sideBySide: sideBySide)
            // It is up already.
            case .search, .newMessage: break
            }
        }
    }
}
