//
//  FeedView.swift
//  Pantopus
//
//  Pulse tab — the public neighborhood feed reached from
//  Hub → pillar(.pulse). Replaces the legacy List-of-Strings stub with
//  the designed Pulse archetype: chip-row filter, intent-colored cards,
//  shimmer skeleton, verified-floor empty state, persistent compose FAB.
//

import SwiftUI
import UIKit

// swiftlint:disable type_body_length file_length

/// Report reasons accepted by `reportPostSchema`
/// (`backend/routes/posts.js:3168`); the Pulse page uses them too.
let pulseReportReasons: [(key: String, label: String)] = [
    ("spam", "Spam"),
    ("harassment", "Harassment"),
    ("inappropriate", "Inappropriate content"),
    ("misinformation", "Misinformation"),
    ("safety", "Safety concern"),
    ("other", "Other")
]

/// Payload handed to the system share sheet.
private struct FeedShareTarget: Identifiable {
    let id: String
    let url: URL
    let sessionId: String?
}

/// The Pulse tab's top-right menu (Pulse S3): Nearby's people entries moved
/// here, beside the page's preferences.
public struct FeedTopMenu {
    /// Opens Connections (the existing screen).
    public let onOpenConnections: @MainActor () -> Void
    /// Opens Beacon Updates; nil while that launch cut is off.
    public let onOpenBeacons: (@MainActor () -> Void)?

    public init(onOpenConnections: @escaping @MainActor () -> Void, onOpenBeacons: (@MainActor () -> Void)? = nil) {
        self.onOpenConnections = onOpenConnections
        self.onOpenBeacons = onOpenBeacons
    }
}

/// Pulse tab entry point.
public struct FeedView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var isVisible = false
    @State private var wasInBackground = false
    @State private var viewModel: PulseFeedViewModel
    /// Map-mode engine. Lazily activated the first time the Map segment
    /// is selected (`FeedMapView.task`).
    @State private var mapViewModel: FeedMapViewModel
    /// Viewing-location switcher above the Nearby feed — RN
    /// `FeedScreen.tsx:151-155`.
    @State private var contextBarViewModel: FeedContextBarViewModel
    /// List / Map segment — mirrors RN `FeedHeader.tsx:35-52`.
    @State private var ownViewMode: FeedViewMode = .list
    /// List / Map held by the caller, when the mode must outlive this screen (the Nearby tab's feed moving between
    /// one stack and two columns as the iPhone Duo folds); nil keeps it here.
    private let heldViewMode: Binding<FeedViewMode>?
    /// In the Pulse split the map goes in the column beside the feed (`FeedMapBeside`): Map keeps the list here.
    @Environment(\.pulseMapBeside) private var mapBeside
    /// The post page of the tab root this feed is pushed in, to show beside it on a big screen; nil in the Pulse tab.
    @Environment(\.openBeside) private var openBeside
    @State private var isSearchVisible = false
    @State private var showsIntentPicker = false
    /// Sports starter tapped in the empty state — presents the compose
    /// flow with the prompt already in the body.
    @State private var sportsStarter: PulseSportsStarter?
    /// Non-nil while the system share sheet is up for one post.
    @State private var shareTarget: FeedShareTarget?
    /// The assistant, opened from the header about what's nearby.
    @State private var askTopic: AIAskTopic?
    @FocusState private var searchFieldFocused: Bool
    /// The header has slid away: scrolling down hides it, and it comes back
    /// at the top of the list (founder request 2026-11-06), or on the map with
    /// a drag down or the reveal capsule (founder request 2026-10-22).
    @State private var headerHidden = false
    @State private var quickReturn = PulseHeaderQuickReturn()
    /// The header block's height and the status bar's: the list starts below
    /// the one, the scrim covers the other.
    @State private var headerHeight: CGFloat = 0
    @State private var topSafeInset: CGFloat = 0
    /// Bumped by the "new posts" pill: the list scrolls back to the top.
    @State private var scrollToTopRequest = 0
    /// Where the last feed screen for this view model left the reader, down the list: a fold or a turn rebuilt the
    /// feed, which goes back to that post (`returnToReadingPost`). Read once, as the screen is made.
    @State private var returnPostId: String?
    /// Whether the reader is scrolling the list, held by reference (it flips with every scroll).
    @State private var listScroll = FeedListScroll()
    /// The list's width: a change re-wraps the posts while the offset stays.
    @State private var listWidth: CGFloat = 0
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let onOpenPost: @MainActor (String) -> Void
    /// Opens a card's author (their profile or business page); nil leaves authors plain.
    private let onOpenAuthor: (@MainActor (PulseAuthorLink) -> Void)?
    private let onCompose: @MainActor (PulseIntent) -> Void
    private let onEmptyCTA: (@MainActor () -> Void)?
    private let onFollowing: (@MainActor () -> Void)?
    private let onBack: (@MainActor () -> Void)?
    /// The top-right menu; nil keeps the plain preferences button.
    private let topMenu: FeedTopMenu?
    /// A card above the Nearby posts (the Pulse tab's quiet-state card).
    /// Type-erased so the slot doesn't make this shared screen generic.
    private let topCard: AnyView?
    /// Runs beside the feed's own read on a pull to refresh (the Pulse tab
    /// re-reads its quiet-state card's meter).
    private let onRefresh: (@MainActor () async -> Void)?
    /// The Nearby feed's header offers "Ask Pantopus" about what's nearby.
    private let asksPantopus: Bool
    /// The Pulse tab's header (founder decision 2026-11-07): List | Map is the
    /// big switch at the top, beside the side menu, with no title. Ask, search
    /// and the preferences sit at the end of the Nearby | Connections row, and
    /// the Sports chip leads the filter chips.
    private let mapSwitchOnTop: Bool
    /// Changes when the feed's tab is tapped again: on this screen (not with a
    /// post open over it) the list goes back to the top, where the header is.
    private let scrollToTop: UUID?
    /// Opens My posts on the Saved tab: "View" on the "Saved." toast
    /// (PULSEREPOST contract §5). Nil leaves the toast without it.
    private let onOpenSaved: (@MainActor () -> Void)?
    /// "Repost with your words" opens the composer on the host's stack, as ✎ does (`onCompose`). Nil opens it over
    /// the feed instead. A sheet opened from a composer the feed itself presents closes again at once, so the
    /// photo picker never stayed up there.
    private let onQuote: (@MainActor (PulseComposeQuote) -> Void)?

    init(
        viewModel: PulseFeedViewModel? = nil,
        mapViewModel: FeedMapViewModel? = nil,
        contextBarViewModel: FeedContextBarViewModel? = nil,
        viewMode: Binding<FeedViewMode>? = nil,
        onOpenPost: @escaping @MainActor (String) -> Void = { _ in },
        onOpenAuthor: (@MainActor (PulseAuthorLink) -> Void)? = nil,
        onCompose: @escaping @MainActor (PulseIntent) -> Void = { _ in },
        onEmptyCTA: (@MainActor () -> Void)? = nil,
        onFollowing: (@MainActor () -> Void)? = nil,
        onBack: (@MainActor () -> Void)? = nil,
        topMenu: FeedTopMenu? = nil,
        topCard: AnyView? = nil,
        onRefresh: (@MainActor () async -> Void)? = nil,
        mapSwitchOnTop: Bool = false,
        scrollToTop: UUID? = nil,
        asksPantopus: Bool = false,
        onOpenSaved: (@MainActor () -> Void)? = nil,
        onQuote: (@MainActor (PulseComposeQuote) -> Void)? = nil
    ) {
        // Swift 5.10 crashes while lowering PulseFeedViewModel() in a default-argument thunk.
        let resolved = viewModel ?? PulseFeedViewModel()
        let map = mapViewModel ?? FeedMapViewModel(surface: resolved.surface)
        _viewModel = State(initialValue: resolved)
        _returnPostId = State(initialValue: resolved.readsFeedTop ? nil : resolved.readingPostId)
        _mapViewModel = State(initialValue: map)
        // The feed's area callback references the context bar weakly. A new
        // area moves the map too.
        _contextBarViewModel = State(initialValue: contextBarViewModel ?? FeedContextBarViewModel {
            Task { await resolved.refresh() }
            Task { await map.followChosenArea() }
        })
        heldViewMode = viewMode
        self.onOpenPost = onOpenPost
        self.onOpenAuthor = onOpenAuthor
        self.onCompose = onCompose
        self.onEmptyCTA = onEmptyCTA
        self.onFollowing = onFollowing
        self.onBack = onBack
        self.topMenu = topMenu
        self.topCard = topCard
        self.onRefresh = onRefresh
        self.mapSwitchOnTop = mapSwitchOnTop
        self.scrollToTop = scrollToTop
        self.asksPantopus = asksPantopus
        self.onOpenSaved = onOpenSaved
        self.onQuote = onQuote
    }

    public var body: some View {
        if WideLayout.mayBeBigScreen, let openBeside {
            FeedBesidePost(
                feed: viewModel,
                map: mapViewModel,
                mapPicked: viewMode == .map,
                openBeside: openBeside,
                onOpenPost: onOpenPost,
                onBack: onBack
            ) { onOpenPost, onBack in
                FeedView(
                    viewModel: viewModel,
                    mapViewModel: mapViewModel,
                    contextBarViewModel: contextBarViewModel,
                    viewMode: heldViewMode ?? $ownViewMode,
                    onOpenPost: onOpenPost,
                    onOpenAuthor: onOpenAuthor,
                    onCompose: onCompose,
                    onEmptyCTA: onEmptyCTA,
                    onFollowing: onFollowing,
                    onBack: onBack,
                    topMenu: topMenu,
                    topCard: topCard,
                    onRefresh: onRefresh,
                    mapSwitchOnTop: mapSwitchOnTop,
                    scrollToTop: scrollToTop,
                    asksPantopus: asksPantopus,
                    onOpenSaved: onOpenSaved,
                    onQuote: onQuote
                )
            }
        } else {
            page
        }
    }

    private var page: some View {
        ZStack(alignment: .bottomTrailing) {
            // The list or the map fills the screen; the header floats over
            // its top and slides away as it scrolls (founder request 2026-10-22),
            // coming back over the list only at its top (founder request 2026-11-06).
            ZStack(alignment: .top) {
                if showsMap {
                    FeedMapView(
                        viewModel: mapViewModel,
                        query: viewModel.mapQuery,
                        searchText: viewModel.searchText,
                        topInset: isHeaderHidden ? Self.revealCapsuleHeight : headerHeight,
                        // The compose button: 52 pt, 40 pt off the bottom.
                        bottomClearance: viewModel.surface == .beacons ? 0 : 52 + Spacing.s10 + Spacing.s2,
                        onContentDrag: mapDragged,
                        onOpenPost: onOpenPost
                    )
                } else {
                    content
                }
                if showsNewPostsPill {
                    newPostsPill { scrollToTopRequest += 1 }
                        .padding(.top, isHeaderHidden ? 0 : headerHeight)
                }
                headerBlock
                    .offset(y: isHeaderHidden && !reduceMotion ? -(headerHeight + topSafeInset) : 0)
                    .opacity(isHeaderHidden && reduceMotion ? 0 : 1)
                    .allowsHitTesting(!isHeaderHidden)
                    .accessibilityHidden(isHeaderHidden)
                statusBarScrim
                if showsMap, isHeaderHidden {
                    revealCapsule
                }
            }
            .background(Theme.Color.appBg)
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topSafeInset = $0 }
            .animation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.25), value: isHeaderHidden)
            if viewModel.surface != .beacons {
                FeedComposeFAB { onCompose(viewModel.activeIntent) }
                    // The guidance pointer "Post to Pulse", on the Pulse tab's own feed.
                    .guidanceAnchor(.tipPulsePost, when: mapSwitchOnTop && viewModel.surface == .pulse)
                    .padding(.trailing, Spacing.s4)
                    .padding(.bottom, Spacing.s10)
            }
        }
        // Anything that changes what's shown brings the header back.
        .onChange(of: showsMap) { _, _ in showHeader() }
        .onChange(of: viewModel.surface) { _, _ in showHeader() }
        .onChange(of: viewModel.activeIntent) { _, _ in showHeader() }
        .onChange(of: viewModel.activeTopic) { _, _ in showHeader() }
        .onChange(of: isSearchVisible) { _, _ in showHeader() }
        .onChange(of: scrollToTop) { _, _ in
            if listScroll.scrollToTop() { viewModel.readsFeedTop = true }
        }
        .onAppear {
            isVisible = true
            // Back on the list from a post or another tab, the reader's place
            // decides: down the feed the header stays away.
            if showsMap { showHeader() }
            viewModel.screens.screenDidAppear()
        }
        // Back from a post or another tab, the search box isn't still typing:
        // the keyboard came back by itself (founder report 2026-10-29).
        .onDisappear {
            isVisible = false
            searchFieldFocused = false
            viewModel.screens.screenDidDisappear()
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .askPantopus($askTopic)
        .task {
            viewModel.onAreaResolved = { [weak contextBarViewModel] in
                contextBarViewModel?.applyCurrent($0)
            }
            viewModel.onFallbackArea = { [weak contextBarViewModel] in
                contextBarViewModel?.fallbackLabel = $0
            }
            // Rebuilt by a fold or a turn: the posts were up all along. Coming back reads as before.
            if viewModel.showsRebuiltScreen { return }
            await viewModel.load()
            if showsNearbyPosts { await NearbyFeedSeen.feedShown() }
        }
        // Back on Nearby from Connections, or loaded after an error.
        .onChange(of: showsNearbyPosts) { _, shown in
            if shown { Task { await NearbyFeedSeen.feedShown() } }
        }
        // Back in the app, `.task` doesn't run again, and "Set an area" has nothing else that reads.
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            switch phase {
            case .background:
                wasInBackground = true
            case .active where wasInBackground:
                wasInBackground = false
                Task { await viewModel.cameBackToApp() }
            default:
                break
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { note in
            // A reaction, a save or a reply on a post's own page changes its card where it is; a new
            // post, an edit or a block reads the list again.
            if let change = note.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange {
                viewModel.apply(change)
            } else {
                Task { await viewModel.refresh() }
            }
        }
        .onAppear { Analytics.track(.screenPulseFeedViewed(intent: viewModel.activeIntent.rawValue)) }
        .confirmationDialog(
            "Filter by intent",
            isPresented: $showsIntentPicker,
            titleVisibility: .visible
        ) {
            ForEach(PulseIntent.filterCases, id: \.rawValue) { intent in
                Button(intent.label) { selectIntent(intent) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .modifier(FeedPostActionSurfaces(
            viewModel: viewModel,
            shareTarget: $shareTarget,
            overflowRow: overflowRow
        ))
        .overlay(alignment: .bottom) { toastOverlay }
        .fullScreenCover(item: $sportsStarter) { starter in
            PulseComposeFlowView(
                prefillFeedIntent: .ask,
                prefillBody: starter.placeholder,
                onCancel: { sportsStarter = nil },
                onPosted: { _ in
                    sportsStarter = nil
                    Task { await viewModel.refresh() }
                }
            )
            .readableColumn()
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pulseFeed")
    }

    private var viewMode: FeedViewMode {
        get { heldViewMode?.wrappedValue ?? ownViewMode }
        nonmutating set {
            if let heldViewMode { heldViewMode.wrappedValue = newValue } else { ownViewMode = newValue }
        }
    }

    /// The map fills this screen: Map is picked and no column beside the feed shows it.
    private var showsMap: Bool {
        viewMode == .map && !mapBeside
    }

    /// The Nearby feed (the one with Ask) shows its current posts or its empty
    /// state: not a copy kept from before, and none waiting behind the pill.
    private var showsNearbyPosts: Bool {
        guard asksPantopus, viewModel.surface == .pulse, viewModel.showsCurrentPosts else { return false }
        switch viewModel.state {
        case .loaded, .empty: return true
        case .loading, .error: return false
        }
    }

    // MARK: - Header

    /// Every item above the posts or the map, in one block that slides away
    /// as the content scrolls down. It comes back at the top of the list, or
    /// as the map is dragged down; over the map a flick up on any of it tucks
    /// it away.
    private var headerBlock: some View {
        VStack(spacing: Spacing.s0) {
            VStack(spacing: Spacing.s0) {
                if mapSwitchOnTop {
                    mapSwitchBar
                } else {
                    topBar
                }
                if viewModel.surface == .beacons {
                    HStack(spacing: Spacing.s4) {
                        if let onEmptyCTA {
                            Button("Find Beacons", action: onEmptyCTA)
                                .frame(minHeight: 44)
                                .accessibilityIdentifier("beacons.find")
                        }
                        if let onFollowing {
                            Button("Following", action: onFollowing)
                                .frame(minHeight: 44)
                                .accessibilityIdentifier("beacons.following")
                        }
                        Spacer()
                    }
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                }
                if viewModel.showsSurfaceToggle {
                    surfaceTabs
                } else if mapSwitchOnTop {
                    // No Nearby | Connections row to sit at the end of: the tools get their own.
                    HStack(spacing: Spacing.s0) {
                        Spacer(minLength: Spacing.s0)
                        headerTools
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s1)
                }
                if isSearchVisible {
                    searchField
                }
                if viewModel.surface == .pulse {
                    FeedContextBar(viewModel: contextBarViewModel)
                }
            }
            .modifier(PulseHeaderFlickRows(gesture: headerFlick, isEnabled: canFlickHeader, scrollsSideways: false))
            VStack(spacing: Spacing.s0) {
                if viewModel.showsTopics, !leadsWithSports {
                    if LaunchFeatures.pulseRedesign {
                        PulseTopicChipRow(activeTopic: viewModel.activeTopic) { topic in
                            chipTapped { Task { await viewModel.selectTopic(topic) } }
                        }
                    } else {
                        // Launch cut #11 off: October 13's one topic lane, Sports.
                        PulseSportsLaneChipRow(activeTopic: viewModel.activeTopic) { topic in
                            chipTapped { Task { await viewModel.selectTopic(topic) } }
                        }
                    }
                }
                chipRow
            }
            .modifier(PulseHeaderFlickRows(gesture: headerFlick, isEnabled: canFlickHeader, scrollsSideways: true))
            VStack(spacing: Spacing.s0) {
                if viewModel.isInSportsLane, let event = viewModel.primarySportsEvent {
                    PulseSportsEventModule(
                        event: event,
                        onSeeThreads: {
                            Task { await viewModel.selectSportsEvent(eventKey: event.eventKey) }
                        },
                        onStartThread: { onCompose(viewModel.activeIntent) }
                    )
                }
                if viewModel.surface == .pulse, let suggestion = viewModel.radiusSuggestion {
                    FeedRadiusSuggestionBanner(
                        suggestion: suggestion,
                        onApply: {
                            Task {
                                if await contextBarViewModel.applyRadius(suggestion.suggestedRadius) {
                                    viewModel.viewingRadiusMiles = suggestion.suggestedRadius
                                }
                            }
                        },
                        onDismiss: { viewModel.dismissRadiusSuggestion() }
                    )
                }
            }
            .modifier(PulseHeaderFlickRows(gesture: headerFlick, isEnabled: canFlickHeader, scrollsSideways: false))
        }
        .background(Theme.Color.appBg)
        // Over the map, a soft edge lifts the header off it.
        .shadow(color: .black.opacity(showsMap ? 0.10 : 0), radius: 6, x: 0, y: 3)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { headerHeight = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pulseHeader")
    }

    /// Hidden only where there's something to scroll it away for, and never
    /// for VoiceOver, while searching, or on the Beacons surface.
    private var isHeaderHidden: Bool {
        guard headerHidden, !voiceOverEnabled, !searchFieldFocused, viewModel.surface != .beacons else { return false }
        if showsMap { return true }
        if case .loaded = viewModel.state { return true }
        return false
    }

    /// Over the map the header can be flicked up out of the way (founder
    /// request 2026-10-22). Not over the list, where it would leave a blank
    /// band above the posts, and never where it may not hide.
    private var canFlickHeader: Bool {
        showsMap && !voiceOverEnabled && !searchFieldFocused && viewModel.surface != .beacons
    }

    /// A mostly vertical drag on the header tucks it away once it has gone
    /// 24 points up, or sooner for a quick flick. The header stays put until
    /// then rather than following the finger: a button carried along under
    /// the finger would still take the tap when it lifts.
    private var headerFlick: some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .onChanged { value in
                guard canFlickHeader, quickReturn.headerDragged(
                    from: value.startLocation,
                    translation: value.translation,
                    predicted: value.predictedEndTranslation
                ) else { return }
                flickHeaderAway()
            }
            .onEnded { _ in quickReturn.headerDragEnded() }
    }

    /// Flicked up: hidden as a map drag would hide it, so the map's drags
    /// and the capsule carry on from there.
    @MainActor
    private func flickHeaderAway() {
        quickReturn.hide()
        if !headerHidden { headerHidden = true }
    }

    /// Keeps the clock readable over whatever slides under it: the page's
    /// background over the list, frosted glass over the map.
    private var statusBarScrim: some View {
        Rectangle()
            .fill(showsMap ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(Theme.Color.appBg))
            .frame(height: topSafeInset)
            .frame(maxHeight: .infinity, alignment: .top)
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private static let revealCapsuleHeight: CGFloat = 44

    /// Over the map with the header away: a glass capsule under the status
    /// bar that brings it back, naming what the map shows.
    private var revealCapsule: some View {
        Button {
            showHeader()
        } label: {
            HStack(spacing: 6) {
                Icon(.chevronDown, size: 14, strokeWidth: 2.4, color: Theme.Color.appText)
                Text(revealCapsuleLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(height: 36)
            .background(Capsule().fill(.regularMaterial))
            .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        // Pulled down, it brings the header back too, as a tap does.
        .simultaneousGesture(
            DragGesture(minimumDistance: 6).onChanged { value in
                let pull = value.translation.height
                if pull >= Self.revealPullDistance, pull > abs(value.translation.width) { showHeader() }
            }
        )
        .padding(.top, Self.revealCapsuleHeight - 36)
        .transition(.move(edge: .top).combined(with: .opacity))
        .accessibilityLabel("Show the Pulse header")
        .accessibilityIdentifier("pulseHeaderReveal")
    }

    /// How far the capsule is pulled down before the header comes back.
    private static let revealPullDistance: CGFloat = 16

    /// "Pulse · All", "Pulse · Event", "Pulse · Connections · Sports".
    private var revealCapsuleLabel: String {
        let surface = viewModel.surface == .pulse ? nil : viewModel.surface.toggleLabel
        let filter = viewModel.isInSportsLane ? "Sports" : viewModel.activeIntent.label
        return (["Pulse", surface, filter].compactMap { $0 }).joined(separator: " · ")
    }

    /// The map was dragged: its content moved `delta` points (`height` > 0:
    /// up). A mostly vertical drag scrolls the header, away after 16 points
    /// up, back after a deliberate 48 down, so panning around doesn't keep
    /// bringing it back.
    @MainActor
    private func mapDragged(_ delta: CGSize) {
        guard abs(delta.height) >= abs(delta.width) * 0.75 else { return }
        if let hidden = quickReturn.scroll(by: delta.height, hideAfter: 16, showAfter: 48) {
            headerHidden = hidden
        }
    }

    /// The list scrolled to `offset` (0 at the top).
    @MainActor
    private func listScrolled(to offset: CGFloat) {
        if let hidden = quickReturn.listScrolled(to: offset, nearTop: headerHeight) {
            headerHidden = hidden
        }
    }

    @MainActor
    private func showHeader() {
        quickReturn.reset()
        if headerHidden { headerHidden = false }
    }

    /// Open the composer pre-filled from a Sports starter prompt.
    @MainActor
    private func onComposeStarter(_ starter: PulseSportsStarter) {
        sportsStarter = starter
    }

    /// Filter chips. Inside a topic lane the post-type row is replaced by
    /// the lane's own mode chips — RN `FeedScreen.tsx:129`. In the Pulse
    /// tab's header the Sports chip leads either row, so it can leave the lane.
    @ViewBuilder private var chipRow: some View {
        if viewModel.isInSportsLane {
            let chips = viewModel.sportsModeChips
            if !chips.isEmpty || leadsWithSports {
                FeedChipRow(
                    chips: chips.map { FeedChipItem(id: $0.mode.rawValue, label: $0.label) },
                    activeId: viewModel.sportsMode.rawValue,
                    skeleton: isInitialLoading,
                    leading: sportsChip
                ) { id in
                    let mode = PulseSportsMode(rawValue: id) ?? .forYou
                    chipTapped { Task { await viewModel.selectSportsMode(mode) } }
                }
            }
        } else {
            FeedChipRow(
                chips: PulseIntent.filterCases.map { FeedChipItem(id: $0.rawValue, label: $0.label) },
                activeId: viewModel.activeIntent.rawValue,
                skeleton: isInitialLoading,
                leading: sportsChip
            ) { id in
                let intent = PulseIntent(rawValue: id) ?? .all
                chipTapped { selectIntent(intent) }
            }
        }
    }

    /// October 13's one topic, Sports, leads the filter chips in the Pulse
    /// tab's header instead of taking a row of its own.
    private var leadsWithSports: Bool {
        mapSwitchOnTop && viewModel.showsTopics && !LaunchFeatures.pulseRedesign
    }

    /// The Sports chip at the head of the filter chips; nil where it has its own row.
    private var sportsChip: AnyView? {
        guard leadsWithSports else { return nil }
        return AnyView(PulseSportsTopicChip(activeTopic: viewModel.activeTopic, height: 28) { topic in
            chipTapped { Task { await viewModel.selectTopic(topic) } }
        })
    }

    /// A chip "tap" that lands as a flick which started on that chip tucks
    /// the header away belongs to the flick: the chip rows only watch the
    /// flick (so they keep scrolling sideways), and SwiftUI can still hand
    /// the chip the touch as the finger lifts.
    @MainActor
    private func chipTapped(_ select: () -> Void) {
        guard !quickReturn.justFlicked else { return }
        select()
    }

    /// The row whose overflow menu is open, if any.
    private var overflowRow: PulsePostCardContent? {
        guard let id = viewModel.overflowPostId,
              case let .loaded(rows) = viewModel.state else { return nil }
        return rows.first { $0.id == id }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toastMessage {
            let action = toastButton(viewModel.toastAction)
            ToastView(message: ToastMessage(text: toast, kind: .neutral), action: action)
                .padding(.bottom, Spacing.s16)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .accessibilityIdentifier("pulseFeedToast")
                // A toast with a button stays long enough to reach it, with VoiceOver too.
                .dismissToast(after: toast, minimum: action == nil ? 2.5 : (voiceOverEnabled ? 12 : 5)) {
                    viewModel.toastMessage = nil
                }
        }
    }

    /// "View" (My posts' Saved tab) or "Undo" (a hide) on the toast; none
    /// when the host can't open My posts.
    private func toastButton(_ action: PulseFeedToastAction?) -> ToastAction? {
        switch action {
        case .viewSaved?:
            guard let onOpenSaved else { return nil }
            return ToastAction(title: PulseFeedToastAction.viewSaved.title) {
                viewModel.toastMessage = nil
                onOpenSaved()
            }
        case let .undoHide(postId)?:
            return ToastAction(title: PulseFeedToastAction.undoHide(postId: postId).title) {
                viewModel.toastMessage = nil
                run { await viewModel.undoHide(postId: postId) }
            }
        case nil:
            return nil
        }
    }

    private var topBar: some View {
        HStack(spacing: Spacing.s0) {
            if let onBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .hitArea(horizontal: 4, vertical: 4)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("pulseBackButton")
            }
            // One line, shrinking a little where the Ask button leaves less room.
            Text(viewModel.surface.title)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s1)
            if viewModel.surface.supportsMapMode {
                viewModeToggle.fixedSize(horizontal: true, vertical: false)
            }
            askButton
            searchButton
            // Beside a post the row is narrower than a phone's: the title needs this button's room, and the chips below
            // offer the same list.
            if !(mapBeside && viewModel.surface.supportsMapMode) {
                Button {
                    showsIntentPicker = true
                } label: {
                    Icon(.filter, size: 18, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .hitArea(horizontal: 4, vertical: 4)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Filter posts")
                .accessibilityIdentifier("pulseFilterButton")
            }
            preferencesButton
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the tools in its top-right.
        .topBarSpansWindow()
    }

    /// What sits beside the List | Map switch in the top row: its spacing, the menu and Messages buttons (44 pt each)
    /// and 🔍 and + (38 pt each, 2026-12-20). Worked out once: inline, the row was too long for the compiler to check.
    private static let mapSwitchBesides: CGFloat = 2 * Spacing.s2 + 2 * Spacing.s1 + 2 * 44 + 2 * 38

    /// 🔍 and + beside the chat button (Navigation & UX Simplification, 2026-12-20), then the chat button.
    private var trailingButtons: some View {
        HStack(spacing: Spacing.s1) {
            TopActionButtons(screen: "pulse")
            MessagesButton(accessibilityIdentifier: "nearby.chat")
        }
    }

    /// The Pulse tab's top row (founder decision 2026-11-07): List | Map as
    /// the big switch, between the side menu and the chat button (founder
    /// decision 2026-11-08).
    private var mapSwitchBar: some View {
        HStack(spacing: Spacing.s1) {
            NavigationMenuButton(accessibilityIdentifier: "nearby.menu")
            HStack(spacing: 2) {
                ForEach(FeedViewMode.allCases, id: \.rawValue) { mode in
                    let active = viewMode == mode
                    Button {
                        withAnimation(.easeOut(duration: 0.15)) { viewMode = mode }
                    } label: {
                        HStack(spacing: 6) {
                            Icon(
                                mode.icon,
                                size: 17,
                                strokeWidth: 2.2,
                                color: active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
                            )
                            Text(mode.label)
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(active ? Theme.Color.primarySolid : Color.clear)
                        .clipShape(Capsule())
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("pulseViewModeSegment_\(mode.rawValue)")
                    .accessibilityLabel(mode.label)
                    .accessibilityAddTraits(active ? [.isSelected] : [])
                }
            }
            .padding(3)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(Capsule())
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("pulseViewModeToggle")
            // On an iPad the switch keeps the column's width while the row spans the window (the menu and Messages
            // buttons are 44 pt).
            .keepsColumnWidthInSpanningBar(besides: Self.mapSwitchBesides)
            trailingButtons
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.appBg)
        // On an iPad the row runs the window's width: the menu in its top-left corner, Messages in its top-right.
        .topBarSpansWindow()
    }

    /// Ask, search and the preferences: the end of the Nearby | Connections
    /// row in the Pulse tab's header. (The filter button stays out: the chips
    /// below offer the same list.)
    private var headerTools: some View {
        HStack(spacing: Spacing.s0) {
            askButton
            searchButton
            preferencesButton
        }
    }

    @ViewBuilder private var askButton: some View {
        if asksPantopus {
            AskPantopusButton(accessibilityIdentifier: "pulseAskPantopus") {
                askTopic = .nearby()
            } label: {
                AskPantopusGlyph(size: 19)
                    .frame(width: 32, height: 36)
                    .hitArea(horizontal: 4, vertical: 4)
            }
        }
    }

    private var searchButton: some View {
        Button {
            withAnimation(.easeOut(duration: 0.15)) { toggleSearch() }
        } label: {
            Icon(.search, size: 19, color: Theme.Color.appText)
                .frame(width: 36, height: 36)
                .hitArea(horizontal: 4, vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Search posts")
        .accessibilityIdentifier("pulseSearchButton")
    }

    @ViewBuilder private var preferencesButton: some View {
        if let topMenu {
            topMenuButton(topMenu)
        } else {
            Button {
                viewModel.showsPreferences = true
            } label: {
                Icon(.slidersHorizontal, size: 18, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .hitArea(horizontal: 4, vertical: 4)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Pulse preferences")
            .accessibilityIdentifier("pulsePreferencesButton")
        }
    }

    /// Connections (and Beacons while that launch cut is on), then the page's
    /// preferences: the Pulse tab's top-right menu.
    private func topMenuButton(_ menu: FeedTopMenu) -> some View {
        Menu {
            Button(action: menu.onOpenConnections) {
                Label { Text("Connections") } icon: { Icon(.users) }
            }
            .accessibilityIdentifier("pulseMenuConnections")
            if let onOpenBeacons = menu.onOpenBeacons {
                Button(action: onOpenBeacons) {
                    Label { Text("Beacons") } icon: { Icon(.radio) }
                }
                .accessibilityIdentifier("pulseMenuBeacons")
            }
            Button {
                viewModel.showsPreferences = true
            } label: {
                Label { Text("Pulse preferences") } icon: { Icon(.slidersHorizontal) }
            }
            .accessibilityIdentifier("pulseMenuPreferences")
        } label: {
            Icon(.moreHorizontal, size: 20, color: Theme.Color.appText)
                .frame(width: 36, height: 36)
                .hitArea(horizontal: 4, vertical: 4)
        }
        .accessibilityLabel("More")
        .accessibilityIdentifier("pulseMoreMenu")
    }

    /// Nearby / Connections surface toggle — RN
    /// `src/components/feed/FeedSurfaceTabs.tsx:19-33`. Switching hits
    /// `GET /api/posts/feed?surface=place|connections`.
    private var surfaceTabs: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(FeedSurface.toggleSurfaces, id: \.rawValue) { tab in
                let active = viewModel.surface == tab
                Button {
                    selectSurface(tab)
                } label: {
                    HStack(spacing: 6) {
                        Icon(
                            tab.toggleIcon,
                            size: 15,
                            strokeWidth: 2.2,
                            color: active ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                        )
                        Text(tab.toggleLabel)
                            .font(.system(size: 14, weight: active ? .bold : .medium))
                            .foregroundStyle(active ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                    .overlay(alignment: .bottom) {
                        Rectangle()
                            .fill(active ? Theme.Color.primaryInk : Color.clear)
                            .frame(height: 2)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.toggleLabel)
                .accessibilityAddTraits(active ? [.isSelected] : [])
                .accessibilityIdentifier("pulseSurfaceTab_\(tab.rawValue)")
            }
            if mapSwitchOnTop {
                headerTools
                    .padding(.leading, Spacing.s2)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // A container, so the tabs and the tools beside them keep their own identifiers.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pulseSurfaceTabs")
    }

    /// List / Map segmented pill. RN hides it on the `personas`
    /// (Beacons) surface — `FeedHeader.tsx:36`.
    private var viewModeToggle: some View {
        HStack(spacing: 2) {
            ForEach(FeedViewMode.allCases, id: \.rawValue) { mode in
                let active = viewMode == mode
                Button {
                    withAnimation(.easeOut(duration: 0.15)) { viewMode = mode }
                } label: {
                    HStack(spacing: 5) {
                        Icon(
                            mode.icon,
                            size: 13,
                            strokeWidth: 2.4,
                            color: active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
                        )
                        Text(mode.label)
                            .font(.system(size: 11.5, weight: .bold))
                            .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                    }
                    .padding(.horizontal, 10)
                    .frame(height: 26)
                    .background(active ? Theme.Color.primarySolid : Color.clear)
                    .clipShape(Capsule())
                    .hitArea(vertical: 9)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("pulseViewModeSegment_\(mode.rawValue)")
                .accessibilityLabel(mode.label)
                .accessibilityAddTraits(active ? [.isSelected] : [])
            }
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(Capsule())
        .accessibilityIdentifier("pulseViewModeToggle")
    }

    private var searchField: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 14, color: Theme.Color.appTextMuted)
                .allowsHitTesting(false)
            TextField(
                "Search posts",
                text: Binding(
                    get: { viewModel.searchText },
                    set: { viewModel.searchText = $0 }
                )
            )
            .font(Theme.Font.role(.small))
            .foregroundStyle(Theme.Color.appText)
            .focused($searchFieldFocused)
            .submitLabel(.search)
            .accessibilityIdentifier("pulseSearchField")
            if !viewModel.searchText.isEmpty {
                Button {
                    viewModel.searchText = ""
                } label: {
                    Icon(.x, size: 13, color: Theme.Color.appTextMuted)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 36)
        // Clearing the box keeps typing.
        .typesInFieldOnTap($searchFieldFocused)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .background(Theme.Color.appBg)
    }

    @MainActor
    private func toggleSearch() {
        isSearchVisible.toggle()
        if isSearchVisible {
            searchFieldFocused = true
        } else {
            viewModel.searchText = ""
            searchFieldFocused = false
        }
    }

    private var isInitialLoading: Bool {
        if case .loading = viewModel.state { return true }
        return false
    }

    /// The list's frames start below the header, which floats over them.
    private var content: some View {
        Group {
            switch viewModel.state {
            case .loading:
                loadingFrame
            case let .empty(content):
                emptyFrame(content)
            case let .loaded(rows):
                populatedFrame(rows)
            case let .error(message):
                errorFrame(message: message)
            }
        }
        .safeAreaPadding(.top, headerHeight)
    }

    private var loadingFrame: some View {
        ScrollView(.vertical, showsIndicators: true) {
            VStack(spacing: 1) {
                FeedSkeletonCard(edgeToEdge: true)
                FeedSkeletonCard(withTitle: true, edgeToEdge: true)
                FeedSkeletonCard(edgeToEdge: true)
                FeedSkeletonCard(edgeToEdge: true)
            }
            .background(Theme.Color.appBorderSubtle)
            .padding(.vertical, Spacing.s3)
        }
        .accessibilityIdentifier("pulseFeedLoading")
    }

    @ViewBuilder
    private func emptyFrame(_ content: FeedEmptyContent) -> some View {
        if let card = nearbyTopCard {
            // The quiet-state card sits above the empty state; together they scroll.
            ScrollView(.vertical, showsIndicators: true) {
                VStack(spacing: Spacing.s3) {
                    card
                        .padding(.bottom, Spacing.s5)
                    emptyStack(content)
                }
                .padding(Spacing.s5)
                .closesKeyboardFirst(searchFieldFocused)
            }
            .scrollDismissesKeyboard(.immediately)
            .accessibilityIdentifier("pulseFeedEmpty")
        } else {
            VStack(spacing: Spacing.s3) {
                Spacer()
                emptyStack(content)
                Spacer()
            }
            .padding(Spacing.s5)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .closesKeyboardFirst(searchFieldFocused)
            .accessibilityIdentifier("pulseFeedEmpty")
        }
    }

    /// The empty state's icon, words, button, scope footer and starters.
    @ViewBuilder
    private func emptyStack(_ content: FeedEmptyContent) -> some View {
        Icon(content.icon, size: 32, strokeWidth: 1.8, color: Theme.Color.primaryInk)
            .frame(width: 72, height: 72)
            .background(Theme.Color.primary50)
            .clipShape(Circle())
        Text(content.headline)
            .font(.system(size: 20, weight: .bold))
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.center)
        Text(content.body)
            .font(.system(size: 13.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 268)
        Button {
            if viewModel.needsArea {
                Task { await contextBarViewModel.openSwitcher() }
            } else if viewModel.quietTopic != nil {
                Task { await viewModel.selectTopic(nil) }
            } else if let onEmptyCTA {
                onEmptyCTA()
            } else {
                onCompose(viewModel.activeIntent)
            }
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(content.ctaIcon, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                Text(content.ctaLabel)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, 22)
            .frame(height: 44)
            .background(Theme.Color.primarySolid)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(viewModel.quietTopic == nil ? "pulseEmptyCreatePost" : "pulseTopicShowAll")
        if let emphasis = content.footerEmphasis, !emphasis.isEmpty {
            HStack(spacing: Spacing.s2) {
                Icon(content.footerIcon, size: 13, color: Theme.Color.appTextMuted)
                Group {
                    Text(content.footerLead)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        + Text(emphasis)
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        + Text(content.footerTrail)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.top, Spacing.s4)
        }
        // Sports lane starter prompts — tapping one opens the
        // composer pre-filled (RN `FeedEmptyState` starters).
        if viewModel.isInSportsLane {
            PulseSportsStarterRow { starter in
                onComposeStarter(starter)
            }
            .padding(.top, Spacing.s4)
        }
    }

    /// The top card, on the Nearby surface only.
    private var nearbyTopCard: AnyView? {
        viewModel.surface == .pulse ? topCard : nil
    }

    private func populatedFrame(_ rows: [PulsePostCardContent]) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: true) {
                // While Search posts has the keyboard, a tap on the posts
                // only closes it (founder request 2026-10-29).
                postList(rows)
                    .closesKeyboardFirst(searchFieldFocused)
            }
            .scrollDismissesKeyboard(.immediately)
            .refreshable { await refreshFeedAndCard() }
            .onPulseListScroll { offset in listScrolled(to: offset) }
            .onChange(of: scrollToTopRequest) { _, _ in
                viewModel.readsFeedTop = true
                withAnimation { proxy.scrollTo(firstPostID ?? Self.listTopID, anchor: .top) }
            }
            // A new area's (or filter's) posts start at their top, as the pill's do.
            .onChange(of: viewModel.listReplacements) { _, _ in
                Task { @MainActor in scrollToTopRequest += 1 }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { listWidth = $0 }
            .onChange(of: listWidth) { oldWidth, _ in
                // The feed's column changed width (a fold or a turn, the split view settling): the posts re-wrap
                // while the offset stays, so a reader down the list goes back to their post.
                guard oldWidth > 0, !viewModel.readsFeedTop, let postId = viewModel.readingPostId else { return }
                Task { await scrollBack(to: postId, proxy: proxy) }
            }
            .task { await returnToReadingPost(proxy) }
        }
        .accessibilityIdentifier("pulseFeedList")
    }

    /// Puts the reader's post back at the top of the list after a fold or a
    /// turn rebuilt the feed.
    private func returnToReadingPost(_ proxy: ScrollViewProxy) async {
        guard let postId = returnPostId else { return }
        returnPostId = nil
        await scrollBack(to: postId, proxy: proxy)
    }

    /// Posts far down sit at estimated heights until they come near: the first
    /// scroll brings the post's neighbors in, and the later ones, once they have
    /// laid out, put it exactly at the top.
    private func scrollBack(to postId: String, proxy: ScrollViewProxy) async {
        for delayMs: UInt64 in [16, 80, 250] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(postId, anchor: .top)
        }
    }

    /// The "new posts" pill shows over the list, below the header.
    private var showsNewPostsPill: Bool {
        guard !showsMap, viewModel.newPostsCount > 0, case .loaded = viewModel.state else { return false }
        return true
    }

    private static let listTopID = "pulseFeedTop"

    /// The first post on screen now: the pill scrolls to it (a lazy list
    /// can always find a post's row; the 1 pt marker is gone once far away).
    private var firstPostID: String? {
        guard case let .loaded(rows) = viewModel.state else { return nil }
        return rows.first?.id
    }

    /// Scrolled less than this from the top still reads as "at the top".
    private static let topSlack: CGFloat = 40

    /// "3 new posts": a refresh found new posts while the reader was further
    /// down; tapping shows them and goes back to the top.
    private func newPostsPill(scrollToTop: @escaping @MainActor () -> Void) -> some View {
        Button {
            viewModel.showNewPosts()
            // After the new page is in the list: a scroll in the same update is
            // undone by the list keeping the reader's rows in place.
            Task { @MainActor in scrollToTop() }
        } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.arrowUp, size: 14, color: Theme.Color.appTextInverse)
                Text(viewModel.newPostsCount == 1 ? "1 new post" : "\(viewModel.newPostsCount) new posts")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 36)
            .background(Theme.Color.primary600)
            .clipShape(Capsule())
            .pantopusShadow(.sm)
        }
        .buttonStyle(.plain)
        .padding(.top, Spacing.s2)
        .accessibilityIdentifier("pulseFeedNewPosts")
    }

    private func postList(_ rows: [PulsePostCardContent]) -> some View {
        LazyVStack(spacing: Spacing.s0) {
            // Whether the reader is at the top decides if new posts slide in or
            // wait behind the pill: where this marker is in the scroll view, not
            // whether it appeared (a pushed post coming back re-appears it).
            // The header's height reaches the list as its safe area, where the
            // scroll view's coordinates start: 0 is the list's top, just under
            // the header, whatever its height (at the top this marker is at 12).
            Color.clear
                .frame(height: 1)
                .id(Self.listTopID)
                .onGeometryChange(for: Bool.self) { proxy in
                    proxy.frame(in: .scrollView).minY > -Self.topSlack
                } action: { atTop in
                    viewModel.isReadingAtTop = atTop
                }
                .accessibilityHidden(true)
            if let card = nearbyTopCard {
                card
                    .padding(Spacing.s3)
            }
            if rows.isEmpty, !viewModel.searchText.isEmpty {
                Text("No posts match your search")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.s8)
            }
            ForEach(rows) { row in
                postCard(row)
                    .onAppear {
                        let id = row.id
                        Task { await viewModel.loadMoreIfNeeded(rowId: id) }
                    }
                    // The post the reader scrolls to the top of the list is where they are, for a feed screen a
                    // fold or a turn puts up next (`readingPostId`); the first post going back below the top is
                    // the reader back at the top. Layouts move the posts too (a fold re-wraps them before the
                    // screen is rebuilt); only the reader's scrolling moves their place.
                    .onGeometryChange(for: FeedPostPlace.self) { proxy in
                        FeedPostPlace(proxy.frame(in: .scrollView))
                    } action: { place in
                        guard listScroll.isScrolling else { return }
                        if place == .acrossTop {
                            viewModel.readingPostId = row.id
                            viewModel.readsFeedTop = false
                        } else if place == .belowTop, row.id == rows.first?.id {
                            viewModel.readsFeedTop = true
                        }
                    }
            }
            if viewModel.isLoadingMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityLabel("Loading more posts")
            } else if let message = viewModel.loadMoreError {
                VStack(spacing: Spacing.s2) {
                    Text(message)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Button("Try again") {
                        Task { await viewModel.retryLoadMore() }
                    }
                    .font(.system(size: 14, weight: .semibold))
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("pulseFeedLoadMoreRetry")
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s3)
            } else if viewModel.canLoadMore {
                // The list's end asks for the next page as it comes on screen, and again after every read: a
                // load-more a refresh held off or dropped, or a page that added nothing to show, goes on from here.
                Color.clear
                    .frame(height: 1)
                    .id(viewModel.loadMoreKey)
                    .onAppear { Task { await viewModel.loadMoreAtEnd() } }
                    .accessibilityHidden(true)
            }
            Spacer(minLength: 80)
        }
        .padding(.vertical, Spacing.s3)
        // Hands the list's UIKit scroll view to `listScroll`, for whether the reader is scrolling it.
        .background(alignment: .topLeading) {
            FeedScrollViewProbe(listScroll: listScroll)
                .frame(width: 0, height: 0)
                .accessibilityHidden(true)
        }
    }

    private func postCard(_ row: PulsePostCardContent) -> some View {
        let onRSVP: (@MainActor () -> Void)? = {
            guard row.attendees != nil else { return nil }
            return { @MainActor in react(to: row.id) }
        }()
        let seeded = row.actions.isSeeded
        var onOverflow: (@MainActor () -> Void)?
        var onDismissSeeded: (@MainActor () -> Void)?
        var onToggleSave: (@MainActor () -> Void)?
        var onToggleRepost: (@MainActor () -> Void)?
        if seeded {
            onDismissSeeded = { @MainActor in run { await viewModel.dismissSeededFact(factId: row.id) } }
        } else {
            onOverflow = { @MainActor in viewModel.overflowPostId = row.id }
            onToggleSave = { @MainActor in run { await viewModel.toggleSave(postId: row.id) } }
            // ↻ opens the Repost chooser: Repost (or Undo repost) and Repost with your words.
            onToggleRepost = { @MainActor in viewModel.openRepostChooser(postId: row.id) }
        }
        var onOpenAuthorLink: (@MainActor () -> Void)?
        if let link = row.authorLink, let onOpenAuthor {
            onOpenAuthorLink = { onOpenAuthor(link) }
        }
        return PulsePostCard(
            content: row,
            onTap: { onOpenPost(row.id) },
            onPickReaction: { emoji in run { await viewModel.pickReaction(postId: row.id, emoji: emoji) } },
            onRSVP: onRSVP,
            onOverflow: onOverflow,
            onDismissSeeded: onDismissSeeded,
            onToggleSave: onToggleSave,
            onToggleRepost: onToggleRepost,
            onOpenAuthor: onOpenAuthorLink,
            onOpenQuotedPost: onOpenPost,
            // The chooser opens from this card's ↻, pointing at it.
            repostChooser: seeded ? nil : PulseCardRepostChooser(
                target: Binding(get: { viewModel.repostChooser }, set: { viewModel.repostChooser = $0 }),
                onToggle: { postId in run { await viewModel.toggleRepost(postId: postId) } },
                onQuote: beginQuote
            )
        )
        // The post opens out of this card and closes back into it.
        .itemZoomSource(.post, id: row.id)
    }

    /// "Repost with your words": the composer opens on the host's stack when it has one, over the feed otherwise.
    private func beginQuote(_ postId: String) {
        if let onQuote, let quote = viewModel.quote(for: postId) {
            onQuote(quote)
        } else {
            viewModel.beginQuote(postId: postId)
        }
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load Pulse")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                refresh()
            } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("pulseFeedRetry")
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("pulseFeedError")
    }

    @MainActor
    private func selectIntent(_ intent: PulseIntent) {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await viewModel.selectIntent(intent)
        }
    }

    /// Fire-and-forget helper for the overflow actions.
    @MainActor
    private func run(_ operation: @escaping @MainActor () async -> Void) {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await operation()
        }
    }

    @MainActor
    private func selectSurface(_ next: FeedSurface) {
        guard next != viewModel.surface else { return }
        // Land on the list while the new surface loads; the map picks the
        // new surface up through its `FeedMapQuery`. A map beside the feed
        // stays: the list already shows here.
        if !mapBeside { viewMode = .list }
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await viewModel.selectSurface(next)
        }
    }

    @MainActor
    private func react(to postId: String) {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await viewModel.tapReaction(postId: postId)
        }
    }

    @MainActor
    private func refresh() {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await viewModel.refresh()
        }
    }

    /// Pull to refresh: the feed, and beside it the host's own read.
    @MainActor
    private func refreshFeedAndCard() async {
        let card = onRefresh.map { work in Task { @MainActor in await work() } }
        await viewModel.refresh()
        await card?.value
    }
}

/// Rows of the Pulse header that a flick up tucks away. On rows of buttons
/// the flick takes precedence once the finger has moved, so the button it
/// started on doesn't also take the tap; a tap still reaches the button. On
/// the chip rows it only watches, so they keep scrolling sideways (and their
/// scroll already stops the chip under the finger). Their blank space takes
/// the flick too.
private struct PulseHeaderFlickRows<Flick: Gesture>: ViewModifier {
    let gesture: Flick
    let isEnabled: Bool
    let scrollsSideways: Bool

    func body(content: Content) -> some View {
        let mask: GestureMask = isEnabled ? .all : .subviews
        if scrollsSideways {
            content
                .contentShape(Rectangle())
                .simultaneousGesture(gesture, including: mask)
        } else {
            content
                .contentShape(Rectangle())
                .highPriorityGesture(gesture, including: mask)
        }
    }
}

/// Every modal the Pulse card overflow menu drives: the menu itself, the
/// report-reason picker, the delete + mute confirms, the Repost chooser and
/// the composer it opens for "Repost with your words", the system share
/// sheet, and the Pulse preferences sheet. Split out of `FeedView.body`
/// so the type-checker (and SwiftLint's body-length rule) stay happy.
@MainActor
private struct FeedPostActionSurfaces: ViewModifier {
    let viewModel: PulseFeedViewModel
    @Binding var shareTarget: FeedShareTarget?
    let overflowRow: PulsePostCardContent?

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                "Post options",
                isPresented: presentingOverflow,
                titleVisibility: .visible
            ) {
                overflowMenu
            }
            .confirmationDialog(
                "Report this post?",
                isPresented: presentingReport,
                titleVisibility: .visible
            ) {
                ForEach(pulseReportReasons, id: \.key) { reason in
                    Button(reason.label) {
                        guard let id = viewModel.reportingPostId else { return }
                        viewModel.reportingPostId = nil
                        run { await viewModel.reportPost(postId: id, reason: reason.key) }
                    }
                    .accessibilityIdentifier("pulseFeedReportReason_\(reason.key)")
                }
                Button("Cancel", role: .cancel) { viewModel.reportingPostId = nil }
            } message: {
                Text("Reports are reviewed by the Pantopus team. The author isn't told who reported.")
            }
            .confirmationDialog(
                "Delete post?",
                isPresented: presentingDelete,
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) {
                    guard let id = viewModel.deletingPostId else { return }
                    viewModel.deletingPostId = nil
                    run { await viewModel.deletePost(postId: id) }
                }
                .accessibilityIdentifier("pulseFeedDeleteConfirm")
                Button("Cancel", role: .cancel) { viewModel.deletingPostId = nil }
            } message: {
                Text("This will permanently remove your post.")
            }
            .confirmationDialog(
                muteTitle,
                isPresented: presentingMute,
                titleVisibility: .visible
            ) {
                Button("Mute", role: .destructive) {
                    guard let id = viewModel.mutingPostId else { return }
                    viewModel.mutingPostId = nil
                    run { await viewModel.muteAuthor(postId: id) }
                }
                .accessibilityIdentifier("pulseFeedMuteConfirm")
                Button("Cancel", role: .cancel) { viewModel.mutingPostId = nil }
            } message: {
                Text("You won't see their posts in any feed. You can undo this in Settings → Blocked users.")
            }
            .alert("Close this question?", isPresented: presentingCloseAsk) {
                Button("Close", role: .destructive) {
                    guard let id = viewModel.closingAskPostId else { return }
                    viewModel.closingAskPostId = nil
                    run { await viewModel.closeAsk(postId: id) }
                }
                .accessibilityIdentifier("pulseAskCloseConfirm")
                Button("Cancel", role: .cancel) { viewModel.closingAskPostId = nil }
            } message: {
                Text("It leaves Pulse. You can restore it from My posts.")
            }
            .modifier(PulseFeedRepostSurfaces(viewModel: viewModel))
            .sheet(item: $shareTarget) { target in
                SystemShareSheet(items: [target.url]) {
                    run { await viewModel.recordShare(postId: target.id, sessionId: target.sessionId) }
                }
            }
            .sheet(isPresented: presentingPreferences) {
                FeedPreferencesSheet(
                    onClose: { viewModel.showsPreferences = false },
                    onPrefsChanged: { run { await viewModel.refresh() } }
                )
                .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            }
    }

    @ViewBuilder private var overflowMenu: some View {
        if let row = overflowRow {
            let actions = row.actions
            if actions.canOpenPlan {
                Button("Open plan") {
                    dismissOverflow()
                    viewModel.openPlan(postId: row.id)
                }
                .accessibilityIdentifier("pulseFeedOverflowOpenPlan")
            }
            Button(actions.isSaved ? "Remove from Saved" : "Save post") {
                dismissOverflow()
                run { await viewModel.toggleSave(postId: row.id) }
            }
            .accessibilityIdentifier("pulseFeedOverflowSave")
            // One item, which opens the Repost chooser (contract §2).
            Button(actions.isReposted ? "Undo repost" : "Repost") {
                dismissOverflow()
                viewModel.openRepostChooser(postId: row.id)
            }
            .accessibilityIdentifier("pulseFeedOverflowRepost")
            if viewModel.shareURL(postId: row.id) != nil {
                Button("Share…") {
                    dismissOverflow()
                    run {
                        if let url = await viewModel.authorizeShare(postId: row.id) {
                            shareTarget = FeedShareTarget(id: row.id, url: url, sessionId: AuthManager.shared.sessionId)
                        }
                    }
                }
                .accessibilityIdentifier("pulseFeedOverflowShare")
            }
            if let pinTitle = viewModel.profilePinTitle(postId: row.id) {
                Button(pinTitle) {
                    dismissOverflow()
                    run { await viewModel.toggleProfilePin(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowProfilePin")
            }
            Button("Hide this post") {
                dismissOverflow()
                run { await viewModel.hidePost(postId: row.id) }
            }
            .accessibilityIdentifier("pulseFeedOverflowHide")
            if actions.canFlagNotHelpful {
                Button("Not helpful here") {
                    dismissOverflow()
                    run { await viewModel.markNotHelpful(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowNotHelpful")
            }
            // Pulse S4: everywhere until areas exist (S5 adds "in this area").
            // Not on your own post, which a topic mute never hides.
            if !actions.isSeeded, !actions.isOwner, row.pulseTopic != nil {
                Button("Mute this topic") {
                    dismissOverflow()
                    run { await viewModel.mutePulseTopic(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteThisTopic")
            }
            if actions.canMuteAuthor {
                Button("Mute \(actions.muteEntityName)") {
                    viewModel.overflowPostId = nil
                    viewModel.mutingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteAuthor")
            }
            if actions.canMuteTopic, let topic = actions.topicLabel, !topic.isEmpty {
                Button("Mute \(topic) posts") {
                    dismissOverflow()
                    run { await viewModel.muteTopic(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteTopic")
            }
            if actions.canMarkSolved {
                Button("Mark solved") {
                    dismissOverflow()
                    run { await viewModel.markSolved(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMarkSolved")
            }
            if actions.canKeepAskOpen {
                Button("Keep open 7 more days") {
                    dismissOverflow()
                    run { await viewModel.keepAskOpen(postId: row.id) }
                }
                .accessibilityIdentifier("pulseAskKeepOpen")
            }
            if actions.canCloseAsk {
                Button("Close") {
                    viewModel.overflowPostId = nil
                    viewModel.closingAskPostId = row.id
                }
                .accessibilityIdentifier("pulseAskClose")
            }
            if actions.canReport {
                Button("Report post", role: .destructive) {
                    viewModel.overflowPostId = nil
                    viewModel.reportingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowReport")
            }
            if actions.canDelete {
                Button("Delete post", role: .destructive) {
                    viewModel.overflowPostId = nil
                    viewModel.deletingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowDelete")
            }
            Button("Cancel", role: .cancel) { dismissOverflow() }
        }
    }

    private var muteTitle: String {
        "Mute \(overflowMuteName)?"
    }

    private var overflowMuteName: String {
        guard let id = viewModel.mutingPostId,
              case let .loaded(rows) = viewModel.state,
              let row = rows.first(where: { $0.id == id }) else { return "this author" }
        return row.actions.muteEntityName
    }

    @MainActor
    private func dismissOverflow() {
        viewModel.overflowPostId = nil
    }

    /// Each dialog presents while its view-model id is non-nil and clears
    /// that id when dismissed.
    private var presentingOverflow: Binding<Bool> {
        Binding(
            get: { viewModel.overflowPostId != nil },
            set: { shown in if !shown { viewModel.overflowPostId = nil } }
        )
    }

    private var presentingReport: Binding<Bool> {
        Binding(
            get: { viewModel.reportingPostId != nil },
            set: { shown in if !shown { viewModel.reportingPostId = nil } }
        )
    }

    private var presentingDelete: Binding<Bool> {
        Binding(
            get: { viewModel.deletingPostId != nil },
            set: { shown in if !shown { viewModel.deletingPostId = nil } }
        )
    }

    private var presentingMute: Binding<Bool> {
        Binding(
            get: { viewModel.mutingPostId != nil },
            set: { shown in if !shown { viewModel.mutingPostId = nil } }
        )
    }

    private var presentingCloseAsk: Binding<Bool> {
        Binding(
            get: { viewModel.closingAskPostId != nil },
            set: { shown in if !shown { viewModel.closingAskPostId = nil } }
        )
    }

    private var presentingPreferences: Binding<Bool> {
        Binding(
            get: { viewModel.showsPreferences },
            set: { viewModel.showsPreferences = $0 }
        )
    }

    @MainActor
    private func run(_ operation: @escaping @MainActor () async -> Void) {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await operation()
        }
    }
}

private extension View {
    /// Reports how far the list has scrolled from its top, for the header's
    /// quick return. iOS 18 and later; on iOS 17 the header stays put over
    /// the list (the map still moves it).
    @ViewBuilder
    func onPulseListScroll(_ action: @escaping (CGFloat) -> Void) -> some View {
        if #available(iOS 18.0, *) {
            onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top
            } action: { _, offset in
                action(offset)
            }
        } else {
            self
        }
    }
}

/// Where a post is against the top of the list's viewport.
private enum FeedPostPlace: Equatable {
    case aboveTop, acrossTop, belowTop

    init(_ frame: CGRect) {
        self = frame.maxY <= 0 ? .aboveTop : frame.minY > 0 ? .belowTop : .acrossTop
    }
}

/// Whether the reader is scrolling the feed's list (`FeedView.listScroll`): a finger on it, or a fling it started.
/// Layouts move the posts too (a fold of the iPhone Duo re-wraps them before the screen is rebuilt); only this moves
/// the reader's place.
@MainActor
private final class FeedListScroll {
    weak var scrollView: UIScrollView?

    var isScrolling: Bool {
        guard let scrollView else { return false }
        return scrollView.isTracking || scrollView.isDragging || scrollView.isDecelerating
    }

    /// All the way up from anywhere in the list, as a tap on the status bar
    /// does; false when the list isn't on screen.
    func scrollToTop() -> Bool {
        guard let scrollView, scrollView.window != nil else { return false }
        let top = CGPoint(x: scrollView.contentOffset.x, y: -scrollView.adjustedContentInset.top)
        scrollView.setContentOffset(top, animated: true)
        return true
    }
}

/// Finds the list's UIKit scroll view: it sits in the scroll content, so the scroll view is its nearest ancestor of
/// that kind.
private struct FeedScrollViewProbe: UIViewRepresentable {
    let listScroll: FeedListScroll

    func makeUIView(context _: Context) -> ProbeView {
        let view = ProbeView()
        view.listScroll = listScroll
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: ProbeView, context _: Context) {
        view.listScroll = listScroll
    }

    final class ProbeView: UIView {
        weak var listScroll: FeedListScroll?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var ancestor = superview
            while let view = ancestor, !(view is UIScrollView) {
                ancestor = view.superview
            }
            if let scrollView = ancestor as? UIScrollView {
                listScroll?.scrollView = scrollView
            }
        }
    }
}

#Preview {
    FeedView()
}
