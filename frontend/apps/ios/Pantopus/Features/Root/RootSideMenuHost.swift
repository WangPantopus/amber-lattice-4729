//
//  RootSideMenuHost.swift
//  Pantopus
//
//  The side menu around the tabs. On an iPad window with the room for it
//  (`WideLayout.showsSidebar`, founder, 2026-12-20: "Side menu as a sidebar")
//  the menu stays open on the left as a sidebar, the tabs and their bar beside
//  it, and ☰ folds it away or brings it back; a swipe to the left on it folds
//  it away too (founder, 2026-12-22). Phones, the iPhone Duo and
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
    /// What waits in each ("Orders 2"), as on the strip it stands in for.
    let waiting: [BusinessSubTab: Int]
    /// What the tab was last asked for. `select` is made again after each ask: a pick through an older one counts as made
    /// before it, and is not followed.
    let asked: UUID?
    /// Shows a sub-tab in the tab.
    let select: @MainActor (BusinessSubTab) -> Void

    static func == (lhs: BusinessSidebarSection, rhs: BusinessSidebarSection) -> Bool {
        lhs.tab == rhs.tab && lhs.businessId == rhs.businessId && lhs.title == rhs.title && lhs.shown == rhs.shown
            && lhs.current == rhs.current && lhs.waiting == rhs.waiting && lhs.asked == rhs.asked
    }
}

extension RootTabModel {
    /// The side menu is a sidebar in view beside the tabs.
    var showsSidebar: Bool {
        sidebarFits && !sidebarFolded
    }

    /// What ☰ does where the menu is a sidebar, for VoiceOver; where it slides over, "Menu" says it all.
    var menuHint: String {
        guard sidebarFits else { return "" }
        return sidebarFolded ? "Shows the menu" : "Hides the menu"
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

    /// The menu row whose screen is on view, or under what was opened from it, for the sidebar to light: Settings and
    /// Help at its foot too.
    func litMenuRow(of menu: NavigationDrawerViewModel) -> NavigationDrawerDestination? {
        let rows = (menu.sections.flatMap(\.items) + menu.moreItems).map(\.destination) + [.settings, .helpSupport]
        func row(of route: HubRoute) -> NavigationDrawerDestination? {
            rows.first { HubTabRoot.route(forDrawer: $0, context: menu.context) == route }
        }
        for route in (openRoutes[selected] ?? []).reversed() {
            if let row = row(of: route) ?? row(of: route.asItsRowOpens) { return row }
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

private extension HubRoute {
    /// The screen as its row in the menu opens it. "Orders, bookings & rewards" and "Pay & Wallet" are each one row, on
    /// whichever part a link, "Active now" or Today opened them; so are the map of businesses on a place, and a search
    /// that came with its words.
    var asItsRowOpens: HubRoute {
        switch self {
        case .activityHub, .customerHub, .myOrders, .rewards: .activityHub(segment: nil)
        case .receivedInvoices, .walletAt: .wallet
        case .settingsAt: .menu
        case .businessMapAt: .businessMap
        case .universalSearchFor: .universalSearch
        default: self
        }
    }
}

/// A pick in the menu, a second tap on a tab, or another plan in the Plans tab, waiting for "Discard changes?".
struct HeldSidebarPick {
    let run: @MainActor () -> Void
}

/// The screens of a tab that something is about to take away.
enum RootTabLoss {
    /// Those pushed on its stacks; each stack's first screen stays.
    case pushed
    /// What was opened from its first screen. In a tab of two halves (Mail) the second half starts with the first screen
    /// opened, so there the first ones go too.
    case opened
    /// The tab itself, its first screen with it: on a big screen a form can sit on that one, beside its list (Business
    /// Mode's Items and Hours).
    case all
}

extension RootTabModel {
    /// A screen on one of these tabs' stacks holds something unfinished: typing not saved, a wizard part of the way.
    func holdsUnfinishedScreen(in tabs: [RootTab], losing: RootTabLoss = .opened) -> Bool {
        container?.holdsUnfinishedScreen(in: tabs, losing: losing) ?? false
    }

    /// A pick in the menu that takes screens off a stack: at once, or after the person agrees to lose what is unfinished
    /// there. Their own Back would have asked. A phone's menu picks at once, as it always has.
    func pickInMenu(_ clearing: NavigationDrawerClearing, _ pick: @escaping @MainActor () -> Void) {
        let asked: @MainActor (Bool) -> Void = { _ in pick() }
        run(asked) {
            switch clearing {
            case .place: holdsUnfinishedScreen(in: [.place])
            case .mail: holdsUnfinishedScreen(in: [.mail])
            case .businessTab: holdsUnfinishedScreen(in: [barSelection.isBusinessTab ? barSelection : .businessHome])
            case .business: holdsUnfinishedScreen(in: RootTab.businessTabs, losing: .all)
            case .businessAndPlace:
                holdsUnfinishedScreen(in: RootTab.businessTabs, losing: .all) || holdsUnfinishedScreen(in: [.place])
            }
        }
    }

    /// The tab on screen tapped again, which takes its stacks back to their first screens: the same question before that.
    /// `tap` is told whether it was asked (`agreed`).
    func tapAgain(_ tab: RootTab, _ tap: @escaping @MainActor (_ agreed: Bool) -> Void) {
        run(tap) { holdsUnfinishedScreen(in: [tab], losing: .pushed) }
    }

    private func run(_ pick: @escaping @MainActor (_ agreed: Bool) -> Void, askingIf loses: () -> Bool) {
        if WideLayout.isBigScreen, loses() {
            heldSidebarPick = HeldSidebarPick { pick(true) }
        } else {
            pick(false)
        }
    }
}

/// Where the person is, for the sidebar to read again when a screen opened over a tab has closed.
private struct SidebarMoment: Equatable {
    let tab: RootTab
    /// The first screen over the tab's own.
    let opened: HubRoute?
}

/// The side menu around the tabs: a sidebar beside them, or the menu that slides over them.
struct RootSideMenuHost<Sidebar: View, Menu: View>: ViewModifier {
    let model: RootTabModel
    @ViewBuilder let sidebar: () -> Sidebar
    @ViewBuilder let menu: () -> Menu
    /// Reads what the sidebar shows, as the menu does when it opens. `appearing`: it has just come into view.
    let readSidebar: @MainActor (_ appearing: Bool) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The window has the sidebar's width. Not the width itself: a window being resized would draw the menu anew at
    /// every step of it.
    @State private var isWide = false
    /// The sidebar's last read.
    @State private var lastRead = Date.distantPast

    /// Picked by the device, which never changes: phones keep their tree, and so does the iPhone Duo, whose open screen
    /// (951 pt) never has the room, so folding it builds no tab again.
    func body(content: Content) -> some View {
        if WideLayout.isPad {
            let fits = isWide && textFits
            let minimum = WideLayout.sidebarMinimumWidth
            let shows = fits && !model.sidebarFolded
            TabsBesideSidebar(from: minimumWidth) { content }
                // The sidebar's own surface behind it, for the moment it slides over its empty place.
                .background { if shows { Theme.Color.appSurface.ignoresSafeArea() } }
                .overlay(alignment: .leading) {
                    ZStack(alignment: .leading) {
                        if shows {
                            sidebar()
                                .frame(width: RootSidebar.width)
                                .menuSwipesAway { model.sidebarFolded = true }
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
                .onGeometryChange(for: Bool.self) { $0.size.width >= minimum } action: { isWide = $0 }
                .onChange(of: fits, initial: true) { _, fits in model.sidebarFits = fits }
                .task(id: shows) { if shows { read(appearing: true) } }
                // Never opened, it reads when what a row or a tab opened has closed (a home added, a bill paid), and on
                // another tab once a minute has gone by.
                .onChange(of: SidebarMoment(tab: model.selected, opened: model.openRoutes[model.selected]?.first)) { old, new in
                    let isDue = old.tab == new.tab ? old.opened != nil : Date().timeIntervalSince(lastRead) > 60
                    if shows, isDue { read() }
                }
                .modifier(RootDiscardQuestion(model: model))
        } else {
            content.overlay { menu() }
                .modifier(RootDiscardQuestion(model: model))
        }
    }

    private func read(appearing: Bool = false) {
        lastRead = Date()
        readSidebar(appearing)
    }

    /// A sidebar shows at this text size, in a window with the room for it.
    private var textFits: Bool {
        WideLayout.showsSidebar(width: .greatestFiniteMagnitude, dynamicTypeSize: dynamicTypeSize)
    }

    /// The narrowest window with the sidebar in it; nil while it is folded away, and at the text sizes without one.
    private var minimumWidth: CGFloat? {
        textFits && !model.sidebarFolded ? WideLayout.sidebarMinimumWidth : nil
    }
}

/// "Discard changes?" for `RootTabModel.heldSidebarPick`. "Keep editing" goes back to the screen: a menu that slid over it
/// closes.
private struct RootDiscardQuestion: ViewModifier {
    let model: RootTabModel

    func body(content: Content) -> some View {
        content.background {
            Color.clear
                .alert("Discard changes?", isPresented: asks, presenting: model.heldSidebarPick) { held in
                    Button("Discard", role: .destructive) { held.run() }
                    Button("Keep editing", role: .cancel) { model.showsNavigationMenu = false }
                } message: { _ in
                    Text("You'll lose any unsaved edits.")
                }
                // The menu sits outside the tabs' tint, and so would the question's buttons.
                .tint(Theme.Color.primaryTint)
        }
    }

    private var asks: Binding<Bool> {
        Binding(get: { model.heldSidebarPick != nil }, set: { if !$0 { model.heldSidebarPick = nil } })
    }
}

private enum RootSidebar {
    /// Leaves a 13-inch iPad held upright (1,024 pt) the 742 pt the tabs need for a list with its item beside it.
    static let width: CGFloat = 280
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
