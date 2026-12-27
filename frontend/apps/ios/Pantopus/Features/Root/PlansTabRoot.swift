//
//  PlansTabRoot.swift
//  Pantopus
//
//  The Plans tab (Pulse S3; with the Pulse redesign off too, founder decision
//  2026-10-17), present only while the `plans` switch is on (`RootTabView`
//  adds and removes it at runtime). The same Plans screens the Nearby tab
//  used to open on: the map (board F1) with its list sheet (F2), the plan
//  screens pushed on this stack, and the host composer as a full-screen
//  cover. Plan links, pushes and Today's plan cards arrive through
//  `PlansNavigator`. With the redesign off, the list has no "More nearby"
//  rows: Pulse and Connections are on the Nearby tab beside it.
//
//  The map's plans, filters, selection and camera, and the sheets over it
//  (Area and time, the assistant), are held here, above the screen that
//  shows them, so a new layout for the same screen (the iPhone Duo folded or
//  unfolded) starts where the last one was.
//
//  On a wide screen (an iPad, the iPhone Duo open, held sideways or half
//  folded like a book; founder approved the drawing 2026-11-04) the list is a
//  column beside the map (`PlansListColumn`, `PlansMapBeside`) and a plan
//  opens in the column, the map keeping its place beside it. A swipe left
//  puts the column away for the whole map, a swipe from the left edge brings
//  it back (`PlansListStowing`, founder 2026-11-23). The column is this same
//  stack, so a fold keeps the plan open and every sheet over it; folded, or
//  upright (too narrow for the column beside a map), it is the map and
//  sheet again. A plan's own pages (its requests, its chat, a new time) open
//  beside it, in the map's place (`PlansPagesBeside`).
//

import SwiftUI

public struct PlansTabRoot: View {
    @Environment(RootTabModel.self) private var rootTabs
    /// Regular width (the iPhone Duo open) puts the list beside the map, where the screen is wide enough.
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var plansFlags = PlansFlags.shared
    @State private var plans = PlansNavigator.shared
    @State private var plansPath: [PlansRoute] = []
    @State private var hostRequest: PlansHostRequest?
    /// The plan just posted, opened once the composer has gone.
    @State private var postedPlanId: String?
    @State private var map = PlansMapViewModel()
    @State private var showsAreaPicker = false
    /// The assistant, opened from the map's header about plans.
    @State private var askTopic: AIAskTopic?
    /// The pages of the open plan beside it, in the map's place, and whether the screen has room for one.
    @State private var pages = PlansPagesBeside()
    /// The Duo's fold while it is half folded like a book.
    @State private var fold: CGRect?
    /// The list beside the map is put away, the map on the whole screen (`PlansListStowing`).
    @State private var listStowed = false
    /// How far a swipe has moved the column so far: left while it puts the list away, right while one from the
    /// screen's edge brings it back.
    @State private var listSwipe: CGFloat = 0
    /// The tab's first screen has appeared, and a moment later is showing: a handed-over plan waits for that.
    @State private var rootAppeared = false
    @State private var rootHasShown = false

    public init() {}

    public var body: some View {
        // Read in layout, so the first pass already picks the map and sheet or the two columns.
        GeometryReader { proxy in
            let beside = isSideBySide(width: proxy.size.width)
            let (column, besideColumn) = columnEdges(in: proxy.size.width)
            // A page with a person open beside its list has the plan's room too.
            let aside = beside && pages.isPlanAside
            let stowed = beside && listStowed || aside
            // The map starts at the column's edge (never under it: Apple's Maps mark and Legal link stay in sight)
            // and widens as the column slides away, following a swipe.
            ZStack(alignment: .topLeading) {
                if beside {
                    PlansMapBeside(viewModel: map, selectedId: planBesideMap, onOpen: openFromMap)
                        .safeAreaPadding(.leading, max(0, besideColumn + columnOffset(column: besideColumn, stowed: listStowed)))
                        // Kept where it is under a plan's page, and shown again when the page closes.
                        .allowsHitTesting(!pages.isOpen)
                        .accessibilityHidden(pages.isOpen)
                }
                NavigationStack(path: $plansPath) {
                    plansRoot(beside: beside)
                        .ignoresSafeArea(.container, edges: columnIgnores(beside: beside))
                        .toolbar(.hidden, for: .navigationBar)
                        .swipesBackFromEdge()
                        .navigationDestination(for: PlansRoute.self) { route in
                            // The map fills a wide screen; the plan pages keep a readable column.
                            PlansDestination(route: route, path: $plansPath) { hostRequest = PlansHostRequest(start: $0) }
                                .pushedPage(route)
                                .readableColumn()
                                .ignoresSafeArea(.container, edges: columnIgnores(beside: beside))
                        }
                }
                .environment(\.plansListBesideMap, beside)
                .plansColumn(pages)
                .frame(width: beside ? column : nil)
                .overlay(alignment: .trailing) {
                    if beside {
                        Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
                    }
                }
                .offset(x: beside ? columnOffset(column: column, stowed: stowed) : 0)
                .plansListSwipesAway(enabled: beside && !stowed) { moved in
                    // A plan stays beside its open page: only the map takes the whole screen.
                    if !pages.isOpen { listSwipe = -moved }
                } onEnd: { completes in
                    withAnimation(PlansListStow.animation) {
                        if completes, !pages.isOpen { listStowed = true }
                        listSwipe = 0
                    }
                }
                .allowsHitTesting(!stowed && (beside || !pages.isOpen))
                .keysRest(while: stowed || (!beside && pages.isOpen))
                .accessibilityHidden(stowed || (!beside && pages.isOpen))
                if stowed, !aside {
                    PlansListStowedControls(onShowList: showList)
                        .opacity(listSwipe > 0 ? 0 : 1)
                        .transition(.opacity)
                    PlansListEdgePull { moved in
                        listSwipe = min(moved, column)
                    } onEnd: { completes in
                        withAnimation(PlansListStow.animation) {
                            if completes { listStowed = false }
                            listSwipe = 0
                        }
                    }
                }
                // By its place in the stack, so a page that slides away stays over the one it uncovers.
                ForEach(Array(pages.stack.enumerated()), id: \.element.id) { place, page in
                    PlansPageBeside(
                        page: page,
                        pages: pages,
                        room: beside ? PlanPageRoom(beside: proxy.size.width - besideColumn, alone: proxy.size.width) : nil
                    ) { hostRequest = PlansHostRequest(start: $0) }
                        .padding(.leading, beside && !aside ? besideColumn : 0)
                        // Nothing of the map shows in the room kept clear beside the Duo's fold.
                        .background { if beside { Theme.Color.appBg.padding(.leading, aside ? 0 : column).ignoresSafeArea() } }
                        .transition(beside ? .identity : .move(edge: .trailing))
                        .zIndex(Double(place + 1))
                }
            }
            .onChange(of: beside, initial: true) { _, beside in
                pages.hasRoom = beside
                if beside {
                    // Put away the last time the screen was wide, the list comes back with the plan opened since.
                    if !plansPath.isEmpty { listStowed = false }
                    openSelectedPlan()
                }
            }
        }
        .readsActiveFold($fold)
        .accessibilityIdentifier("plansTabRoot")
        .offersKeys(create: hostKey)
        .onChange(of: plansPath) { old, path in
            pages.columnChanged(to: path)
            // Back to the list beside the map: no plan is selected there.
            if pages.hasRoom, path.isEmpty, map.selectedId != nil { map.clearSelection() }
            // Back from the plan a new account opened on: the app's usual first screen (JOURNEYS 2, change 3).
            if PlanFirstOpen.shared.leftPlan(path: path) { rootTabs.selected = .place }
            rootTabs.chatCardStackChanged(in: .plans, from: old, to: path)
        }
        .sheet(isPresented: $showsAreaPicker) {
            PlansAreaPicker(viewModel: map) { showsAreaPicker = false }
                // The card's height on an iPad: a navigation stack has none of its own.
                .frame(idealHeight: 300)
                .presentationDetentsFittingContentOnIPad([.medium, .large])
                .presentationBackground(Theme.Color.appSurface)
        }
        .askPantopus($askTopic)
        .fullScreenCover(item: $hostRequest, onDismiss: openPostedPlan) { request in
            PlanComposerRoot(start: request.start, isPrivate: request.isPrivate) { posted in
                postedPlanId = posted
                hostRequest = nil
            }
        }
        .onChange(of: AppScenes.shared.waiting(plans.pending, in: rootTabs.sceneID)) { _, _ in consumePlansHandOff() }
        .onChange(of: AppScenes.shared.waiting(plans.pendingHost, in: rootTabs.sceneID)) { _, _ in consumePlansHandOff() }
        .onChange(of: plansFlags.plans) { _, isOn in
            // Plans switched off: nothing of Plans is left open (the bar drops this tab).
            if !isOn {
                plansPath = []
                pages.close()
                hostRequest = nil
                showsAreaPicker = false
                askTopic = nil
            }
        }
        .onChange(of: rootTabs.reselection?.id) { _, _ in
            if let again = rootTabs.reselection, again.tab == .plans { closePages(agreed: again.agreed) }
        }
        .onChange(of: rootTabs.selected) { _, selected in
            // Another tab (a link's, Messages): the plan a new account opened on stays here as any plan would.
            if selected != .plans { PlanFirstOpen.shared.forget() }
        }
        .onChange(of: rootTabs.restingTab) { _, _ in consumePlansHandOff() }
        .task { consumePlansHandOff() }
        .onAppear { consumePlansHandOff() }
    }

    /// ⌘N does what "Host" does, on the list and on the map, the list slid away beside it too; not on an open plan or page.
    private var hostKey: AppCommandAction? {
        guard pages.hasRoom ? plansPath.isEmpty || listStowed : plansPath.isEmpty && !pages.isOpen else { return nil }
        return AppCommandAction(title: "Host a Plan") { plansActions.host(nil) }
    }

    /// The stack's first screen: the list beside the map, or the map with the list in its sheet.
    private func plansRoot(beside: Bool) -> some View {
        Group {
            if beside {
                PlansListColumn(viewModel: map, actions: plansActions)
            } else {
                PlansMapView(viewModel: map, actions: plansActions)
            }
        }
        .guidanceScreen(.plans)
        .onAppear(perform: rootShown)
    }

    /// The tab's first screen came on for the first time. A plan handed over before that (a link's, or a new
    /// account's first plan, opening this tab for the first time) is pushed only once that screen is really
    /// showing, and as a tap on it would push it. Put on the stack before its first screen had ever been on screen,
    /// or without the push's animation, the plan did not go back with a swipe from the left edge.
    private func rootShown() {
        guard !rootAppeared else { return }
        rootAppeared = true
        Task { @MainActor in
            // Appearing is not yet showing: the stack puts its first screen on screen in the next moments.
            try? await Task.sleep(for: .milliseconds(150))
            rootHasShown = true
            consumePlansHandOff()
        }
    }

    /// Two columns: regular width, with room for the phone-width column beside the narrowest iPhone's width (as
    /// the Nearby tab decides). Upright, the open iPhone Duo (669 pt) keeps the map and its sheet.
    private func isSideBySide(width: CGFloat) -> Bool {
        horizontalSizeClass == .regular && SideBySideColumnWidth.nearby.fitsBeside(in: width)
    }

    /// Where the column ends and what is beside it starts: a phone's width; on the iPhone Duo half folded like a book,
    /// each side of its fold, as in Messages and Pulse.
    private func columnEdges(in width: CGFloat) -> (column: CGFloat, beside: CGFloat) {
        let nearby = SideBySideColumnWidth.nearby
        guard let fold, fold.height > fold.width, fold.minX >= nearby.min, fold.minX <= nearby.max,
              width - fold.maxX >= 340 else { return (nearby.ideal, nearby.ideal) }
        return (fold.minX, fold.maxX)
    }

    /// Beside the map the column is in the screen's middle, so the side tab bar's inset on the screen's trailing
    /// edge isn't its own. Under the system tab bar (Mail off) it reached the column's screens anyway and left them
    /// 84 pt short of the column's edge.
    private func columnIgnores(beside: Bool) -> Edge.Set {
        beside ? .trailing : []
    }

    /// Where the column sits: at the screen's leading edge, off it while the list is away, or part way while a swipe
    /// moves it.
    private func columnOffset(column: CGFloat, stowed: Bool) -> CGFloat {
        stowed ? min(0, -(column + 1) + listSwipe) : min(0, listSwipe)
    }

    /// "Show list", or a plan opening in the column: the list comes back beside the map.
    private func showList() {
        guard listStowed else { return }
        withAnimation(PlansListStow.animation) {
            listStowed = false
            listSwipe = 0
        }
    }

    /// The plan shown selected on the map beside the list: the one open in the column, else the pin tapped.
    private var planBesideMap: String? {
        for route in plansPath.reversed() {
            if case let .plan(id, _) = route { return id }
        }
        return map.selectedId
    }

    /// A pin tapped on the map beside the list opens its plan in the column, in place of one open there. It stays
    /// selected too, so folded the stack's plan closes back to that pin's card, as on a phone.
    private func openFromMap(_ pin: PlanPinDTO) {
        showList()
        let route = PlansRoute.plan(id: pin.id, intent: .view)
        leavingChanges(for: [route], keeping: pin.id) {
            map.select(pin)
            if let card = map.selectedCard { PlansStoreReads.seed(card) }
            guard plansPath != [route] else { return }
            if plansPath.isEmpty {
                plansPath = [route]
            } else {
                replacePath(with: [route])
            }
        }
    }

    /// Unfolded with a pin's card open: its plan opens in the column.
    private func openSelectedPlan() {
        guard plansPath.isEmpty, let id = map.selectedId else { return }
        if let card = map.selectedCard { PlansStoreReads.seed(card) }
        replacePath(with: [.plan(id: id, intent: .view)])
    }

    /// A screen a link asked for, in place of what is open. One of a plan's own pages opens beside its plan where there is
    /// room for both, over what isn't saved yet for that plan.
    private func openLinked(_ route: PlansRoute) {
        // Tapped in a chat in this tab: on top of the chat, wherever it is open.
        if rootTabs.takesOnTop(in: .plans) { return pages.isOpen ? pages.push(route) : plansPath.append(route) }
        if case let .plan(id, .chat) = route, showsChat(of: id) { return }
        if let planId = route.planOfPage, pages.takes(pageOf: planId) {
            let stays = PlansPagesBeside.plan(in: plansPath) == planId && !plansPath.contains(route)
            let column = stays ? plansPath : [.plan(id: planId, intent: .view)]
            leavingChanges(for: column, keeping: planId) {
                plansPath = column
                pages.open(route, beside: column, again: true)
            }
        } else {
            leavingChanges(for: [route], keeping: pages.hasRoom ? route.openedPlan : nil) {
                // Its pages cover the column: nothing in it shows until they go.
                if !pages.hasRoom { pages.close() }
                plansPath = [route]
            }
        }
    }

    /// "Message guests" on a plan that is open: its chat comes to the front, or its screen opens it. False: the plan isn't
    /// open yet, and opens with its chat.
    private func showsChat(of planId: String) -> Bool {
        if case let .planChat(chat)? = pages.stack.last?.route ?? plansPath.last, chat.planId == planId {
            pages.callChat()
            return true
        }
        guard let open = plansPath.first, open.openedPlan == planId,
              pages.takes(pageOf: planId) || open == .plan(id: planId, intent: .chat) else { return false }
        leavingChanges(for: [open], keeping: planId) {
            pages.chatAsked = planId
            plansPath = [open]
        }
        return true
    }

    /// Runs `open`, which shows `column` and leaves only the pages of `plan` open (nil: none). Changes that aren't saved
    /// ask "Discard changes?" before they go, as they do for a pick in the side menu.
    private func leavingChanges(for column: [PlansRoute], keeping plan: String?, _ open: @escaping @MainActor () -> Void) {
        if pages.losesChanges(keeping: plan, andColumn: column.starts(with: plansPath)) {
            rootTabs.heldSidebarPick = HeldSidebarPick(run: open)
        } else {
            open()
        }
    }

    /// Another plan in place of the one open, with no push or pop.
    private func replacePath(with routes: [PlansRoute]) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { plansPath = routes }
    }

    /// "See your plan" (H8): pushed after the composer is gone, since a screen
    /// pushed under a full-screen cover never learns it came on screen.
    private func openPostedPlan() {
        if let id = postedPlanId {
            postedPlanId = nil
            leavingChanges(for: [.plan(id: id, intent: .view)], keeping: id) {
                showList()
                plansPath = [.plan(id: id, intent: .view)]
            }
        } else {
            rootTabs.leftChatForm(in: .plans)
        }
        consumePlansHandOff()
    }

    /// What the Plans map can open.
    private var plansActions: PlansMapActions {
        var actions = PlansMapActions(
            openPlan: { card, id, intent in
                // A second ↩ or tap before its page has come in: it is open already.
                guard plansPath.last != .plan(id: id, intent: intent) else { return }
                if let card { PlansStoreReads.seed(card) }
                let column = plansPath + [.plan(id: id, intent: intent)]
                leavingChanges(for: column, keeping: id) { plansPath = column }
            },
            host: { start in hostRequest = PlansHostRequest(start: start) },
            areaPicker: { showsAreaPicker = true }
        )
        actions.ask = { askTopic = .plans() }
        actions.hostPrivate = { hostRequest = PlansHostRequest(start: nil, isPrivate: true) }
        actions.openChange = { planId in
            // A tap on a card while another plan is still sliding in over it: that plan has the column now.
            guard plansPath.isEmpty || !pages.hasRoom else { return }
            let route = PlansRoute.change(planId: planId)
            leavingChanges(for: plansPath, keeping: planId) {
                if pages.hasRoom { pages.open(route, beside: plansPath) } else { plansPath.append(route) }
            }
        }
        if LaunchFeatures.pulseRedesign {
            actions.openPulse = { rootTabs.selected = .pulse }
            actions.openConnections = { DeepLinkRouter.shared.handle(path: "/connections") }
        }
        return actions
    }

    /// A plan link, a push or a Today card asked for a Plans screen.
    private func consumePlansHandOff() {
        guard rootTabs.restingTab == .plans, plansFlags.plans else { return }
        // Not under the composer: it waits until the composer is gone. Nor before the first screen is showing.
        if let route = AppScenes.shared.waiting(plans.pending, in: rootTabs.sceneID), hostRequest == nil, rootHasShown {
            plans.pending = nil
            showList()
            openLinked(route)
        }
        if let request = AppScenes.shared.waiting(plans.pendingHost, in: rootTabs.sceneID) {
            plans.pendingHost = nil
            hostRequest = request
        }
    }
}

private extension PlansTabRoot {
    /// The tab tapped again goes back to its first screen, so the pages opened beside it go too. `agreed`: the person was
    /// just asked about what isn't saved in this tab, and isn't asked twice.
    func closePages(agreed: Bool) {
        guard pages.isOpen else { return }
        let close: @MainActor () -> Void = {
            withAnimation(pages.hasRoom ? nil : PlansListStow.animation) { pages.close() }
        }
        if !agreed, pages.holdsUnsavedPage { rootTabs.heldSidebarPick = HeldSidebarPick(run: close) } else { close() }
    }
}
