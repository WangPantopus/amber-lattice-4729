//
//  RootSideMenuHost.swift
//  Pantopus
//
//  The side menu around the tabs. On an iPad window with the room for it
//  (`WideLayout.showsSidebar`, founder, 2026-12-20: "Side menu as a sidebar")
//  the menu stays open on the left as a sidebar, the tabs and their bar beside
//  it, and ☰ folds it away or brings it back. Phones, the iPhone Duo and
//  narrower iPad windows keep the menu that slides over (founder, 2026-10-20).
//
//  In Business Mode the sidebar also lists the sub-tabs of the tab on screen
//  (Orders · Bookings · Quotes · Inbox), in place of the strip under the tab's
//  header, so there is one rail, not two. A tab lives in its own hosting
//  controller, which passes on only the tab model (`RootTabEnvironment`), so
//  the two meet there: the sidebar says which tab it lists
//  (`businessSidebarTab`), and that tab's screen what to list
//  (`businessSidebar`).
//

import SwiftUI

/// The sub-tabs of a Business Mode tab, for the sidebar to list.
struct BusinessSidebarSection: Equatable {
    let tab: RootTab
    let businessId: String
    /// The tab's title ("Menu & Hours").
    let title: String
    /// The sub-tabs the person may open, in order.
    let shown: [BusinessSubTab]
    /// The one on screen.
    let current: BusinessSubTab?
    /// Shows a sub-tab in the tab.
    let select: @MainActor (BusinessSubTab) -> Void

    static func == (lhs: BusinessSidebarSection, rhs: BusinessSidebarSection) -> Bool {
        lhs.tab == rhs.tab && lhs.businessId == rhs.businessId && lhs.title == rhs.title && lhs.shown == rhs.shown
            && lhs.current == rhs.current
    }
}

extension RootTabModel {
    /// The side menu is a sidebar in view beside the tabs.
    var showsSidebar: Bool {
        sidebarFits && !sidebarFolded
    }

    /// The Business Mode tab whose sub-tabs the sidebar lists, so that tab leaves out its own strip of them: the tab on
    /// screen, or the one Messages is open over. Nil while the menu slides over or is folded away.
    var businessSidebarTab: RootTab? {
        guard showsSidebar, businessMode != nil, barSelection.isBusinessTab else { return nil }
        return barSelection
    }

    /// What the sidebar lists: that tab's sub-tabs, where it has more than one.
    var listedBusinessSidebar: BusinessSidebarSection? {
        guard let section = businessSidebar, section.tab == businessSidebarTab, section.businessId == businessMode?.id,
              section.shown.count > 1 else { return nil }
        return section
    }

    /// The menu row whose screen is on view, or under what was opened from it, for the sidebar to light.
    func litMenuRow(of menu: NavigationDrawerViewModel) -> NavigationDrawerDestination? {
        let rows = (menu.sections.flatMap(\.items) + menu.moreItems).map(\.destination)
        for route in (openRoutes[selected] ?? []).reversed() {
            if let row = rows.first(where: { HubTabRoot.route(forDrawer: $0, context: menu.context) == route }) { return row }
        }
        return nil
    }

    /// A sub-tab picked in the sidebar. The sidebar stays in view over the screens a sub-tab opened: the tab goes back to
    /// its root first, or the sub-tab would change underneath them.
    func openFromSidebar(_ subTab: BusinessSubTab, of section: BusinessSidebarSection) {
        openBusinessTab(section.tab)
        section.select(subTab)
    }
}

/// The side menu around the tabs: a sidebar beside them, or the menu that slides over them.
struct RootSideMenuHost<Sidebar: View, Menu: View>: ViewModifier {
    let model: RootTabModel
    @ViewBuilder let sidebar: () -> Sidebar
    @ViewBuilder let menu: () -> Menu
    /// The sidebar came into view: it reads what it shows, as the menu does when it opens.
    let onSidebarShown: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The window's width.
    @State private var width: CGFloat = 0

    /// Picked by the device, which never changes: phones keep their tree, and so does the iPhone Duo, whose open screen
    /// (951 pt) never has the room, so folding it builds no tab again.
    func body(content: Content) -> some View {
        if WideLayout.isPad {
            let fits = WideLayout.showsSidebar(width: width, dynamicTypeSize: dynamicTypeSize)
            let shows = fits && !model.sidebarFolded
            TabsBesideSidebar(from: minimumWidth) { content }
                // The sidebar's own surface behind it, for the moment it slides over its empty place.
                .background { if shows { Theme.Color.appSurface.ignoresSafeArea() } }
                .overlay(alignment: .leading) {
                    ZStack(alignment: .leading) {
                        if shows {
                            sidebar()
                                .frame(width: RootSidebar.width)
                                // VoiceOver reads it before the tabs, as it is drawn.
                                .accessibilitySortPriority(1)
                                .transition(.move(edge: .leading))
                        }
                    }
                    // ☰ slides the sidebar; the tabs take their new width at once, so no screen lays out on every frame
                    // of the slide.
                    .animation(.easeOut(duration: 0.22), value: model.sidebarFolded)
                }
                .overlay { if !fits { menu() } }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .onChange(of: fits, initial: true) { _, fits in model.sidebarFits = fits }
                .task(id: shows) { if shows { onSidebarShown() } }
        } else {
            content.overlay { menu() }
        }
    }

    /// The narrowest window with the sidebar in it; nil while it is folded away, and at the text sizes without one.
    private var minimumWidth: CGFloat? {
        let widest = WideLayout.showsSidebar(width: .greatestFiniteMagnitude, dynamicTypeSize: dynamicTypeSize)
        return widest && !model.sidebarFolded ? WideLayout.sidebarMinimumWidth : nil
    }
}

private enum RootSidebar {
    /// As wide as the menu on a phone.
    static let width: CGFloat = 320
}

/// The tabs beside the sidebar: over the whole window, or what the sidebar leaves of it. The window's width is read in the
/// layout pass that uses it; kept in state it arrives a pass late, and turning the iPad would lay every screen out at a
/// wrong width first.
private struct TabsBesideSidebar: Layout {
    /// The narrowest window with the sidebar in it; nil for none.
    let from: CGFloat?

    func sizeThatFits(proposal: ProposedViewSize, subviews _: Subviews, cache _: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let room = from.map { bounds.width >= $0 } == true ? RootSidebar.width : 0
        for subview in subviews {
            subview.place(
                at: CGPoint(x: bounds.minX + room, y: bounds.minY),
                proposal: ProposedViewSize(width: bounds.width - room, height: bounds.height)
            )
        }
    }
}
