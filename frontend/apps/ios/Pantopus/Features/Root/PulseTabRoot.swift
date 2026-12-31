//
//  PulseTabRoot.swift
//  Pantopus
//
//  The Pulse tab (Pulse S3: a tab of the bar, where it used to be a sheet
//  from the Nearby door). Hosts its own NavigationStack so drill-down
//  survives tab switches. Nearby's other content moved here: Connections
//  (and Beacons, while that launch cut is on) open from the page's top-right
//  menu, and the neighborhood meter and "Set up a home" are one quiet-state
//  card at the top of the feed. The launch-cut Tasks and Marketplace surfaces
//  still open over this tab when a link asks for them (`NeighborhoodDoorStore`,
//  `PresentedSurface`: a sheet, or the whole window on an iPad and the open
//  Duo).
//
//  While the Pulse redesign is off (launch cut #11) this is the October 13
//  Pulse instead, inside the bar's Pulse tab (`NeighborhoodTabRoot`, named
//  Nearby until the founder's November 7 decision): the feed (`FeedView`)
//  under its List | Map switch and the side menu, and the tab root presents
//  Tasks and Marketplace itself. On a wide screen (the iPhone Duo open, held
//  sideways) that feed and the open post sit side by side (`PulseSplitView`);
//  the feed's models live here, so a fold or a turn keeps its posts, filters
//  and List / Map.
//

import SwiftUI

// swiftlint:disable file_length

/// Typed routes within the Pulse tab's NavigationStack.
public enum PulseRoute: Hashable {
    case post(postId: String)
    /// `opening` counts the composers opened from the new Pulse's +: each is a place of its own. Two alike would share
    /// one draft, and what the Studio handed over was lost under a post half written there already.
    case compose(intent: String, opening: Int = 0)
    /// "Repost with your words" from a feed card: the composer with the post quoted under the text box.
    case quote(PulseComposeQuote)
    case editPost(postId: String)
    case publicProfile(userId: String)
    /// A DM opened from a profile's Message button.
    case chatConversation(InboxConversationDestination)
    /// My posts on one of its tabs (`MyPostsTab`): "View" on a "Saved." toast opens Saved (PULSEREPOST contract §5).
    case myPosts(initialTab: String)
    /// "View insights" on something of your own (`opensInsights`).
    case insights(InsightsPath)

    /// Stable, Sendable identity key for `.pushedPage(...)` without requiring `InsightsPath` closures to be `Sendable`.
    var pushedPageKey: String {
        switch self {
        case let .post(postId): "post:\(postId)"
        case let .compose(intent, opening): "compose:\(intent):\(opening)"
        case let .quote(quote): "quote:\(quote.id)"
        case let .editPost(postId): "edit:\(postId)"
        case let .publicProfile(userId): "profile:\(userId)"
        case let .chatConversation(dest): "chat:\(dest.hashValue)"
        case let .myPosts(initialTab): "myPosts:\(initialTab)"
        case let .insights(path): "insights:\(path.path)"
        }
    }
}

/// NavigationStack wrapper for the Pulse tab.
public struct PulseTabRoot: View {
    @Environment(AuthManager.self) private var auth
    @Environment(RootTabModel.self) private var rootTabs
    @State private var path = RouteStack<PulseRoute>()
    @State private var navigationReady = false
    @State private var router = DeepLinkRouter.shared
    @State private var door = NeighborhoodDoorStore.shared
    @State private var presentedSurface: PresentedSurface?
    /// The quiet-state card's meter, held here so a pull to refresh re-reads
    /// it with the feed (as a pull on the old Nearby door did).
    @State private var neighborhood = NeighborhoodViewModel()
    /// The October 13 feed's models (posts and filters, map, viewing area) and its List / Map, kept while a fold or
    /// a turn moves the feed between the stack and the two columns.
    @State private var feed: PulseFeedViewModel
    @State private var feedMap: FeedMapViewModel
    @State private var feedArea: FeedContextBarViewModel
    @State private var feedViewMode = FeedViewMode.list
    /// What was open beside the feed, for the stack to show after a fold or a turn upright.
    @State private var routesBeside: [PulseRoute] = []
    /// Keep detail models above both layouts, including the stack's brief route replay.
    @State private var detailModels = PulseDetailModels()
    @State private var restoringRoutes: [PulseRoute] = []

    /// Starts adding a home (the quiet card's "Set up a home"), in the Place tab.
    private let onAddHome: @MainActor () -> Void
    /// Closes the sheet this surface is presented in, when it is one; nil
    /// draws no Back.
    private let onClose: (@MainActor () -> Void)?
    /// The October 13 feed is the bar's Pulse tab (the Pulse redesign off): its header opens with the big List | Map
    /// switch and the side menu (founder decision 2026-11-07).
    private let mapSwitchOnTop: Bool
    /// Whether the Pulse tab has room for the October 13 feed and the open post side by side (the iPhone Duo
    /// open, held sideways).
    private let sideBySide: Bool

    public init(
        onAddHome: @escaping @MainActor () -> Void = {},
        onClose: (@MainActor () -> Void)? = nil,
        mapSwitchOnTop: Bool = false,
        sideBySide: Bool = false
    ) {
        self.onAddHome = onAddHome
        self.onClose = onClose
        self.mapSwitchOnTop = mapSwitchOnTop
        self.sideBySide = sideBySide
        let feed = PulseFeedViewModel()
        let feedMap = FeedMapViewModel(surface: feed.surface)
        _feed = State(initialValue: feed)
        _feedMap = State(initialValue: feedMap)
        // The viewing area above the feed, as `FeedView` makes it: a new area refetches the feed and moves the map.
        _feedArea = State(initialValue: FeedContextBarViewModel {
            Task { await feed.refresh() }
            Task { await feedMap.followChosenArea() }
        })
    }

    private var currentUserId: String {
        if case let .signedIn(user) = auth.state { return user.id }
        return ""
    }

    public var body: some View {
        // A fold or a turn replaces the layout inside (one stack or two columns); this stays, so it sees the change.
        ZStack {
            // "Pulse, reinvented": the Studio the new Pulse's + opens is presented here, outside the navigation stack.
            tabContent.modifier(ReinventedStudioCover())
        }
        .onChange(of: rootTabs.selected, initial: true) { _, selected in
            detailModels.tabSelected(selected == RootTab.pulseHome)
        }
        .onChange(of: isSideBySide) { _, _ in
            if detailModels.layoutChanged() { feed.screens.screensMoved() }
        }
    }

    private var tabContent: some View {
        navigationLayout
            .accessibilityIdentifier("pulseTabRoot")
            .onChange(of: retainedRoutes) { _, routes in
                detailModels.retain(routes: routes, userId: currentUserId)
            }
            .onChange(of: currentUserId) { _, userId in
                detailModels.retain(routes: [], userId: userId)
            }
            .onChange(of: path.routes) { old, routes in
                // A fold empties the stack for a moment and puts it back.
                if restoringRoutes.isEmpty { rootTabs.chatCardStackChanged(in: RootTab.pulseHome, from: old, to: routes) }
            }
            .presentsSurface($presentedSurface)
            .onChange(of: pendingLink) { _, pending in
                consumeDeepLinkIfNeeded(pending: pending)
            }
            .onChange(of: pendingSurface) { _, pending in
                presentPendingSurfaceIfNeeded(pending)
            }
            .onChange(of: rootTabs.selected) { _, selected in
                // A link owned by another tab selects it underneath a presented
                // surface; close it so the destination is visible.
                if selected != RootTab.pulseHome { presentedSurface = nil }
                consumeDeepLinkIfNeeded(pending: pendingLink)
                presentPendingSurfaceIfNeeded(pendingSurface)
            }
            .onChange(of: rootTabs.restingTab) { _, _ in consumeDeepLinkIfNeeded(pending: pendingLink) }
            .task {
                await Task.yield()
                guard !Task.isCancelled else { return }
                navigationReady = true
                consumeDeepLinkIfNeeded(pending: pendingLink)
                presentPendingSurfaceIfNeeded(pendingSurface)
            }
            // The person's made-up name, read before the composer opens so its Post button doesn't move once there.
            .task { await PenNameStore.shared.load() }
    }

    private var retainedRoutes: [PulseRoute] {
        path.routes + routesBeside + restoringRoutes
    }

    private var navigationLayout: some View {
        Group {
            if isSideBySide {
                PulseSplitView(path: $path, map: mapBeside, mayHavePosts: feed.mayHavePosts) {
                    feedPage
                } destination: { route in
                    destination(for: route)
                }
                .onChange(of: path.routes, initial: true) { _, routes in
                    routesBeside = routes
                }
                .onChange(of: feedViewMode) { _, mode in if mode == .map { uncoverMapBeside() } }
            } else {
                NavigationStack(path: navigationPathBinding) {
                    feedPage
                        .readableColumn()
                        .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                        .toolbar(.hidden, for: .navigationBar)
                        .swipesBackFromEdge()
                        .navigationDestination(for: PulseRoute.self) { route in
                            destination(for: route)
                                .readableColumn()
                                .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                                // My posts keeps the system bar (its title, Back and filter), as in the Place stack.
                                .modifier(OwnHeaderBar(drawsOwnHeader: route.drawsOwnHeader))
                                .pushedPage("\(currentUserId)|\(route.pushedPageKey)")
                        }
                }
                .onAppear { stackRoutesBeside() }
            }
        }
    }

    /// The October 13 feed side by side with the post (the Pulse redesign keeps its own stack; "Pulse, reinvented",
    /// only while its switch is on, puts its own list and map side by side).
    private var isSideBySide: Bool {
        sideBySide && !LaunchFeatures.pulseRedesign && !(PulseReinventedFlags.shared.isOn && !ReinventedServer.shared.behind)
    }

    /// Folded or turned upright, the stack starts at the feed: what was open beside it goes back on top once the
    /// stack is up.
    private func stackRoutesBeside() {
        let routes = routesBeside
        restoringRoutes = routes
        routesBeside = []
        guard !routes.isEmpty else { return }
        Task { @MainActor in
            defer { if restoringRoutes == routes { restoringRoutes = [] } }
            await Task.yield()
            guard path.routes.isEmpty || path.routes == routes else { return }
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { path.replace(with: []) }
            await Task.yield()
            withTransaction(transaction) { path.replace(with: routes) }
        }
    }

    @ViewBuilder private var feedPageContent: some View {
        if LaunchFeatures.pulseRedesign {
            // The Pulse page (Pulse S6) reads `GET /api/pulse/feed`.
            PulsePageView(
                onOpenPost: { postId in
                    path.append(.post(postId: postId))
                },
                onCompose: {
                    path.append(.compose(intent: PulseIntent.all.rawValue))
                },
                onEdit: { postId in
                    path.append(.editPost(postId: postId))
                },
                topMenu: topMenu,
                quietCard: quietCard,
                onRefresh: refreshQuietCard,
                isActive: path.isEmpty && rootTabs.selected == RootTab.pulseHome && presentedSurface == nil
            )
        } else if PulseReinventedFlags.shared.isOn, !ReinventedServer.shared.behind {
            // "Pulse, reinvented" (phase 1), only while its switch is on: the one Pulse tab, beside today's feed.
            ReinventedPulseView(onOpenPost: { path.open(.post(postId: $0), sideBySide: isSideBySide) }, onRoute: { path.append($0) })
        } else {
            // Launch cut #11 off: the October 13 feed, `GET /api/posts/feed`.
            FeedView(
                viewModel: feed,
                mapViewModel: feedMap,
                contextBarViewModel: feedArea,
                viewMode: $feedViewMode,
                onOpenPost: { open(.post(postId: $0)) },
                onOpenAuthor: { openAuthor($0) },
                onCompose: { compose($0) },
                onBack: onClose,
                mapSwitchOnTop: mapSwitchOnTop,
                scrollToTop: rootTabs.pulseHomeReselected,
                asksPantopus: true,
                onOpenSaved: savedOpener,
                onQuote: quoteOpener
            )
        }
    }

    /// Nearby's people entries, in the page's top-right menu.
    private var topMenu: FeedTopMenu {
        var onOpenBeacons: (@MainActor () -> Void)?
        // Launch cut #1: Beacons stays hidden while the cut is on.
        if LaunchFeatures.beacon {
            onOpenBeacons = { DeepLinkRouter.shared.handle(path: "/beacons") }
        }
        return FeedTopMenu(
            onOpenConnections: { DeepLinkRouter.shared.handle(path: "/connections") },
            onOpenBeacons: onOpenBeacons
        )
    }

    /// The neighborhood meter or "Set up a home", above the Nearby posts.
    private var quietCard: AnyView {
        AnyView(PulseQuietCard(viewModel: neighborhood, onSetUpHome: onAddHome))
    }

    /// A pull to refresh re-reads the quiet card's meter beside the feed.
    private func refreshQuietCard() async {
        await neighborhood.refresh()
    }

    private var navigationPathBinding: Binding<NavigationPath> {
        Binding(
            get: { path.navigationPath },
            set: { path.replaceNavigationPath($0) }
        )
    }

    private func consumeDeepLinkIfNeeded(pending: DeepLinkRouter.Destination?) {
        // The bar's Pulse tab, whichever root hosts it (launch cut #11 on or off).
        guard navigationReady, rootTabs.restingTab == RootTab.pulseHome, let pending, pending == pendingLink else { return }
        // With the redesign off, /nearby opens "Verified homes nearby" in the
        // Place stack: leave it to the root dispatcher, which can run after us.
        if pending == .pulse, !LaunchFeatures.pulseRedesign { return }
        switch pending {
        case .feed, .pulse:
            // Side by side the feed is in view already.
            if isSideBySide { uncoverMapBeside() } else { path.replaceNavigationPath(NavigationPath()) }
            _ = router.consume()
        case let .post(id):
            _ = router.consume()
            openLinkedPost(id)
        default:
            break
        }
    }

    private func presentPendingSurfaceIfNeeded(_ pending: NeighborhoodDoorStore.Surface?) {
        guard let pending, rootTabs.selected == RootTab.pulseHome else { return }
        door.pendingSurface = nil
        // Pulse is this tab itself; launch cuts #3/#4 never open a hidden surface.
        guard pending != .pulse, pending.isAvailableAtLaunch else { return }
        presentedSurface = PresentedSurface(pending, replacing: presentedSurface)
    }

    @MainActor
    private func pop() {
        if !path.isEmpty { path.removeLast() }
    }

    /// "View" on "Saved.": Saved on its posts, over this tab. My posts keeps its own Saved tab.
    private var savedOpener: (@MainActor () -> Void)? {
        { SavedDoor.open("posts") }
    }

    @ViewBuilder
    private func destination(for route: PulseRoute) -> some View {
        switch route {
        case let .post(postId):
            PulsePostDetailView(
                postId: postId,
                currentUserId: currentUserId.isEmpty ? nil : currentUserId,
                viewModel: detailModels.model(postId: postId, userId: currentUserId),
                onBack: pop,
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                },
                onEdit: { id in
                    Task { @MainActor in path.append(.editPost(postId: id)) }
                },
                onOpenBusiness: { business in
                    // The Pulse stack has no business-profile route; hand the
                    // public `/business/:key` link (a username or an id) to the
                    // router, which opens it in the Hub tab's stack.
                    Task { @MainActor in DeepLinkRouter.shared.handle(path: "/business/\(business)") }
                },
                onOpenSaved: savedOpener,
                onOpenPost: { id in path.append(.post(postId: id)) },
                onContentLoaded: { router.completePostArrival(id: postId) }
            )
            // A post link opened over another post replaces this stack entry;
            // a new identity gives the new post its own view model and load.
            .id(postId)
            .onDisappear { router.completePostArrival(id: postId) }
        case let .compose(intent, _):
            PulseComposeFlowView(
                prefillFeedIntent: PulseIntent(rawValue: intent),
                session: detailModels.composeSession(for: route, userId: currentUserId),
                onCancel: { pop() },
                onPosted: { _ in pop() }
            )
            // Another kind picked in its place is a composer of its own.
            .id(route)
        case let .quote(quote):
            quoteComposer(quote, route: route)
        case let .editPost(postId):
            PulseComposeFlowView(
                editingPostId: postId,
                session: detailModels.composeSession(for: route, userId: currentUserId),
                onCancel: { pop() },
                onPosted: { _ in pop() }
            )
        case let .publicProfile(userId):
            PublicProfileView(
                userId: userId,
                viewModel: detailModels.profileModel(for: route, profileId: userId, userId: currentUserId),
                onBack: pop,
                onOpenMessages: { profile in
                    Task { @MainActor in path.append(.chatConversation(.directMessage(with: profile))) }
                },
                onOpenGig: { gigId in
                    // The Pulse stack has no gig-detail route; hand the
                    // public `/gig/:id` link to the router, which opens it
                    // where tasks live (the Tasks sheet, or the Place stack
                    // while Open gigs is cut).
                    Task { @MainActor in DeepLinkRouter.shared.handle(path: "/gig/\(gigId)") }
                },
                onOpenProfile: { reviewerId in
                    Task { @MainActor in path.append(.publicProfile(userId: reviewerId)) }
                },
                onOpenPost: { postId in
                    Task { @MainActor in path.append(.post(postId: postId)) }
                }
            )
        case let .chatConversation(dest):
            chatConversation(dest)
        case let .myPosts(initialTab):
            Self.myPostsScreen(initialTab: initialTab) { path.append($0) }
        case let .insights(asked):
            InsightsPage(asked: asked, onBack: pop)
        }
    }
}

private extension PulseTabRoot {
    /// ✎ or ⌘N on the feed. Side by side the feed stays in view while a post is written: that one stays as it is, and one
    /// nothing is written in gives its place to the kind picked now.
    func compose(_ intent: PulseIntent) {
        let next = PulseRoute.compose(intent: intent.rawValue)
        if case .compose = path.last {
            guard path.last != next, !detailModels.losesWords(in: Array(path.routes.suffix(1))) else { return }
            path.removeLast()
        }
        path.append(next)
    }

    /// The link waiting, while this window is the one to open it.
    var pendingLink: DeepLinkRouter.Destination? {
        router.pending(in: rootTabs.sceneID)
    }

    /// The surface to present, while this window is the one to open it.
    var pendingSurface: NeighborhoodDoorStore.Surface? {
        AppScenes.shared.waiting(door.pendingSurface, in: rootTabs.sceneID)
    }
}

extension PulseTabRoot {
    /// "Repost with your words" from a feed card, on this stack as ✎'s composer is: a composer the feed presented
    /// itself lost every sheet it opened (the photo picker closed again at once).
    private var quoteOpener: @MainActor (PulseComposeQuote) -> Void {
        { quote in
            // Side by side the card stays in view: its repost being written isn't opened a second time.
            if case let .quote(open) = path.last, open.id == quote.id { return }
            path.append(.quote(quote))
        }
    }

    private func quoteComposer(_ quote: PulseComposeQuote, route: PulseRoute) -> some View {
        PulseComposeFlowView(
            quoting: quote,
            session: detailModels.composeSession(for: route, userId: currentUserId),
            onCancel: { pop() },
            onPosted: { _ in pop() }
        )
    }

    private func chatConversation(_ dest: InboxConversationDestination) -> some View {
        ChatConversationView(
            viewModel: detailModels.conversationModel(for: dest, userId: currentUserId) {
                ChatConversationViewModel(
                    mode: dest.threadMode,
                    counterparty: dest.counterparty,
                    counterpartyAvatarURL: dest.avatarURL.flatMap(URL.init(string:)),
                    currentUserId: currentUserId,
                    initialTopic: dest.initialTopic
                )
            },
            mode: dest.kind,
            onOpenProfile: { userId in
                Task { @MainActor in path.append(.publicProfile(userId: userId)) }
            },
            onBack: pop
        )
        // The whole screen has no tab bar; beside the feed, the bar stays.
        .hidesTabBar(!isSideBySide)
    }
}

/// A fold replaces the detail view, but must not replace an unfinished reply,
/// a post being written (the composer's step and draft), or where a
/// conversation, a post or a profile was being read. Models leave this account-scoped cache when
/// their routes actually close.
@MainActor
private final class PulseDetailModels {
    private var userId = ""
    private var models: [String: PulsePostDetailViewModel] = [:]
    private var composeSessions: [PulseRoute: PulseComposeSession] = [:]
    private var conversations: [InboxConversationDestination: ChatConversationViewModel] = [:]
    private var profiles: [PulseRoute: PublicProfileViewModel] = [:]
    /// Since when the tab has been the one picked; nil while another is.
    private var selectedSince: Date?

    func model(postId: String, userId: String) -> PulsePostDetailViewModel {
        if self.userId != userId { retain(routes: [], userId: userId) }
        if let model = models[postId] { return model }
        let model = UnsentReplies.shared.page(postId: postId, viewerId: userId.isEmpty ? nil : userId)
        models[postId] = model
        return model
    }

    /// The composer open at this route (`.compose`, `.quote` or `.editPost`).
    func composeSession(for route: PulseRoute, userId: String) -> PulseComposeSession {
        if self.userId != userId { retain(routes: [], userId: userId) }
        if let session = composeSessions[route] { return session }
        let isEditing = if case .editPost = route { true } else { false }
        let isQuoting = if case .quote = route { true } else { false }
        let session = PulseComposeSession(editing: isEditing, quoting: isQuoting)
        // Opened from the new Pulse's + (Moment | Post): it starts with what the Studio held, and shows the way back.
        if case .compose = route, let draft = ReinventedCreateSwitch.shared.take() { session.start(with: draft) }
        composeSessions[route] = session
        return session
    }

    /// A conversation opened from a profile's Message button.
    func conversationModel(
        for destination: InboxConversationDestination,
        userId: String,
        make: () -> ChatConversationViewModel
    ) -> ChatConversationViewModel {
        if self.userId != userId { retain(routes: [], userId: userId) }
        if let model = conversations[destination] { return model }
        let model = make()
        conversations[destination] = model
        return model
    }

    /// A profile opened from a post, a reply or another profile: what is loaded, its tab and where it was read.
    func profileModel(for route: PulseRoute, profileId: String, userId: String) -> PublicProfileViewModel {
        if self.userId != userId { retain(routes: [], userId: userId) }
        if let model = profiles[route] { return model }
        let model = PublicProfileViewModel(userId: profileId)
        profiles[route] = model
        return model
    }

    /// Whether something still being written is open on these routes: a post, a reply or a message.
    func holdsUnsent(in routes: [PulseRoute]) -> Bool {
        routes.contains { route in
            switch route {
            case .compose, .quote, .editPost: true
            case let .post(postId): Self.isWritten(models[postId]?.composerText) || models[postId]?.selectedReplyAttachment != nil
            case let .chatConversation(chat):
                Self.isWritten(conversations[chat]?.composerText) || conversations[chat]?.queuedAttachments.isEmpty == false
            case .publicProfile, .myPosts, .insights: false
            }
        }
    }

    /// Whether something written is lost with these routes: a post its own ✕ would ask about. A reply waits for its post to
    /// open again (`UnsentReplies`), and a chat keeps its message on the device.
    func losesWords(in routes: [PulseRoute]) -> Bool {
        routes.contains { composeSessions[$0]?.holdsChanges == true }
    }

    private static func isWritten(_ text: String?) -> Bool {
        text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    /// The tab was picked, or another one was.
    func tabSelected(_ isSelected: Bool) {
        selectedSince = isSelected ? Date() : nil
    }

    /// The tab moved its screens to its other layout. With the tab up a moment, that is a fold or a turn (not the
    /// tab coming back): the open screens move, and the ones under them show for a moment as the stack is rebuilt.
    /// None of them reads again for it. Returns whether it was such a move.
    func layoutChanged() -> Bool {
        guard let selectedSince, Date().timeIntervalSince(selectedSince) >= 0.5 else { return false }
        models.values.forEach { $0.screens.screensMoved() }
        composeSessions.values.forEach { $0.screensMoved() }
        return true
    }

    func retain(routes: [PulseRoute], userId: String) {
        let postIds = Set(routes.compactMap { route -> String? in
            guard case let .post(postId) = route else { return nil }
            return postId
        })
        models = self.userId == userId ? models.filter { postIds.contains($0.key) } : [:]
        let open = self.userId == userId ? composeSessions.filter { routes.contains($0.key) } : [:]
        composeSessions.filter { open[$0.key] == nil }.values.forEach { $0.closed() }
        composeSessions = open
        conversations = self.userId == userId
            ? conversations.filter { routes.contains(.chatConversation($0.key)) }
            : [:]
        profiles = self.userId == userId ? profiles.filter { routes.contains($0.key) } : [:]
        self.userId = userId
    }
}

#Preview {
    PulseTabRoot()
        .environment(AuthManager.previewSignedIn)
        .environment(RootTabModel())
}

// MARK: - The feed's map beside it, and its guidance cards

private extension PulseTabRoot {
    /// The feed's map for the column beside it, while Map is picked; a pin's post opens there as a card's does.
    var mapBeside: AnyView? {
        guard feedViewMode == .map else { return nil }
        return AnyView(FeedMapBeside(feed: feed, map: feedMap) { open(.post(postId: $0)) })
    }

    /// Map picked beside the feed: the map takes the place of what was open there, as another card's post does. What is
    /// being written stays, and the map shows once it closes.
    func uncoverMapBeside() {
        if !detailModels.holdsUnsent(in: path.routes) { path.replace(with: []) }
    }

    var feedPage: some View {
        feedPageContent
            // The Pulse tab's card and its pointers, once the feed has loaded.
            .guidanceScreen(.pulse, ready: feedLoaded)
    }

    /// The feed has shown its posts or its empty state (the Pulse redesign's page loads on its own).
    var feedLoaded: Bool {
        if LaunchFeatures.pulseRedesign { return true }
        switch feed.state {
        case .loaded, .empty: return true
        case .loading, .error: return false
        }
    }
}

private extension PulseTabRoot {
    /// A feed card's post, a pin's, or an author's profile: on top of the stack, or side by side in the column beside the
    /// feed, in place of what is open there.
    func open(_ route: PulseRoute) {
        leavingWords { path.open(route, sideBySide: isSideBySide) }
    }

    /// A feed card's author: a person's profile, or a business's page, which the router opens in the Hub tab's stack (as
    /// the post page's business header does).
    func openAuthor(_ author: PulseAuthorLink) {
        switch author {
        case let .person(userId): open(.publicProfile(userId: userId))
        case let .business(businessId): DeepLinkRouter.shared.handle(path: "/business/\(businessId)")
        }
    }

    /// Runs `open`, which takes away what is open in the column beside the feed. The feed stays in view there, and one tap
    /// on another card dropped a post half written: "Discard changes?" comes first, as on the composer's ✕. A stack has
    /// nothing to ask: its composer covers the feed. Returns whether the person is asked.
    @discardableResult
    func leavingWords(_ open: @escaping @MainActor () -> Void) -> Bool {
        guard isSideBySide, detailModels.losesWords(in: path.routes) else {
            open()
            return false
        }
        rootTabs.heldSidebarPick = HeldSidebarPick(run: open)
        return true
    }

    /// A post link: an Around you story's post opens the Story Reader in Today (AYM contract §3.6); any other post is
    /// pushed on this stack, as always.
    func openLinkedPost(_ id: String) {
        let onTop = rootTabs.takesOnTop(in: RootTab.pulseHome)
        Task { @MainActor in
            if await AroundYouStoryProbe.isStory(postId: id) {
                router.completePostArrival(id: id)
                rootTabs.chatPostIsStory(onTop: onTop)
                router.handle(path: "/app/today/around/\(id)")
            } else if onTop {
                path.append(.post(postId: id))
            } else {
                let asks = leavingWords {
                    path.replaceNavigationPath(NavigationPath())
                    path.append(.post(postId: id))
                }
                // Kept writing, the link has arrived all the same: it doesn't come again at the next launch.
                if asks { router.completePostArrival(id: id) }
            }
        }
    }
}
