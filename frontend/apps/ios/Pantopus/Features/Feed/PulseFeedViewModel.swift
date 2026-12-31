//
//  PulseFeedViewModel.swift
//  Pantopus
//
//  Backs the Pulse feed (Hub → Pulse pillar). Fetches
//  `GET /api/posts/feed?surface=place|connections` and refetches when the
//  surface toggle, the topic chips (Nearby: `topic`, Pulse S4) or the
//  chip-row filter changes. Reactions (an emoji, or an Event's Going) show
//  at once and hit `POST /api/posts/:id/like`; the card overflow menu drives save /
//  repost / share / hide / mute / topic mute / not-helpful / solve / report /
//  delete against `backend/routes/posts.js`.
//

import CoreLocation
import Foundation
import Logging
import Observation

// swiftlint:disable file_length type_body_length

/// The button on a feed toast (PULSEREPOST contract §5–§7).
public enum PulseFeedToastAction: Sendable, Equatable {
    /// "View": My posts, on the Saved tab.
    case viewSaved
    /// "Undo": the hide (Hide, or "Not helpful here") is taken back.
    case undoHide(postId: String)

    public var title: String {
        switch self {
        case .viewSaved: "View"
        case .undoHide: "Undo"
        }
    }
}

/// Render state for the Pulse feed screen.
public enum PulseFeedState: Sendable {
    case loading
    case empty(FeedEmptyContent)
    case loaded([PulsePostCardContent])
    case error(message: String)
}

/// Per-post client-side overrides applied on top of the last server page.
/// Keeps optimistic save / repost / solve state without re-fetching.
private struct PulsePostOverride {
    var isSaved: Bool?
    var isReposted: Bool?
    var shareCount: Int?
    var isSolved: Bool?
    var hasReacted: Bool?
    var likeCount: Int?
    /// Every post but an Event: its emoji reactions after the viewer's pick.
    var reactions: PostReactions?
    /// The asker kept the Ask open; `expiresAt` is its new end (Pulse S7).
    var keptOpen: Bool?
    var expiresAt: String?
    /// Replies counted on the post's own page since this row was read.
    var commentCount: Int?
}

/// What the viewer did to a post on its card (`PulseFeedViewModel.cardActions(on:)`).
struct PulseCardActions: Equatable {
    /// Deleted, closed, hidden or muted here: the card left the list. Not a post that its own page found gone.
    var isTakenOff = false
    /// A reaction, a save or a repost is on its way.
    var isSending = false
    var isSolved = false
    var isKeptOpen = false
    /// The viewer's own reaction, save and repost, as the card shows them. One that couldn't be sent puts them back.
    var own = Own()

    struct Own: Equatable {
        var hasReacted = false
        var reactions: PostReactions?
        var isSaved = false
        var isReposted = false
    }
}

/// One card's values after the viewer's own taps, ahead of the next read.
/// The feed and a person's profile (`ProfilePostCardsModel`) build the same
/// card from a row plus these.
struct PulseCardLiveValues {
    /// An Event's Going: whether the viewer is going, and how many are.
    var hasReacted: Bool
    var likeCount: Int
    /// Every other post's emoji reactions.
    var reactions: PostReactions
    var isSaved: Bool
    var isReposted: Bool
    var shareCount: Int
    var isSolved: Bool
    var expiresAt: String?
    var keptOpen: Bool
    var commentCount: Int
    var pending: Set<PulsePendingAction>

    /// The row as the server sent it, before any tap.
    init(_ post: FeedPostDTO) {
        hasReacted = post.userHasLiked
        likeCount = post.likeCount
        reactions = post.emojiReactions
        isSaved = post.userHasSaved
        isReposted = post.userHasReposted
        shareCount = post.shareCount
        isSolved = post.state == "solved"
        expiresAt = post.expiresAt
        keptOpen = post.keptOpenAt != nil
        commentCount = post.commentCount
        pending = []
    }
}

/// Pulse / Connections / Beacons feed view-model. The same engine backs all
/// three A03 surfaces; `surface` selects the backend query, the verified
/// floor, and the empty-state copy.
@Observable
@MainActor
public final class PulseFeedViewModel {
    /// Current render state.
    public private(set) var state: PulseFeedState = .loading

    /// Which surface this feed renders (Nearby / Connections / Beacons).
    public private(set) var surface: FeedSurface

    /// True when the Nearby / Connections toggle row should render. The
    /// Beacon Updates route locks its surface, matching RN's
    /// `hideSurfaceTabs`.
    public var showsSurfaceToggle: Bool {
        FeedSurface.toggleSurfaces.contains(surface)
    }

    /// Active chip-row filter. Drives the list query and the compose
    /// FAB's pre-fill.
    public private(set) var activeIntent: PulseIntent = .all

    // MARK: - Topics (Nearby only)

    /// The chosen topic chip (Pulse S4): the feed shows only that topic's
    /// posts. Sports and fitness also swaps the post-type chip row for the
    /// Sports lane's mode chips — RN `useFeedFiltering.ts:45-50`.
    public private(set) var activeTopic: PulseTopic?

    /// Mode chip inside the Sports lane.
    public private(set) var sportsMode: PulseSportsMode = .forYou

    /// Event the `event` mode chip is scoped to. Defaults to the primary
    /// active event when the user hasn't picked one.
    public private(set) var eventKey: String?

    /// Currently-active major sports events, highest priority first.
    public private(set) var activeSportsEvents: [ActiveSportsEventDTO] = []

    /// Highest-priority active event — labels the `event` chip and backs
    /// the active-event module.
    public private(set) var primarySportsEvent: ActiveSportsEventDTO?

    /// Topic chips show on Nearby only (the server takes `topic` only there).
    public var showsTopics: Bool {
        surface == .pulse
    }

    /// The chosen topic (not the Sports lane, which has its own empty state)
    /// while Nearby has nothing in it: the empty state says so and offers
    /// every topic again.
    public var quietTopic: PulseTopic? {
        guard case .empty = state, surface == .pulse, !needsArea, let activeTopic, activeTopic != .sports else { return nil }
        return activeTopic
    }

    /// True while the Sports lane is showing.
    public var isInSportsLane: Bool {
        surface == .pulse && activeTopic == .sports
    }

    /// Mode chips for the active lane — the `event` chip is relabelled
    /// with the primary event's short label and hidden when nothing is
    /// live (RN `FeedScreen.tsx:117-127`).
    public var sportsModeChips: [(mode: PulseSportsMode, label: String)] {
        guard isInSportsLane else { return [] }
        let primaryLabel = primarySportsEvent?.chipLabel
        return PulseSportsMode.allCases.compactMap { mode in
            if mode == .event {
                guard let primaryLabel else { return nil }
                return (mode, primaryLabel)
            }
            return (mode, mode.label)
        }
    }

    // MARK: - Radius suggestion

    /// Radius of the viewer's active viewing location. Set by the
    /// context bar so the suggestion ladder lines up with the server.
    public var viewingRadiusMiles: Double = 100 {
        didSet {
            guard viewingRadiusMiles != oldValue else { return }
            // A manual radius change re-arms the banner (RN
            // `useRadiusSuggestion.ts:117-122`).
            radiusSuggestionDismissed = false
            recomputeRadiusSuggestion()
        }
    }

    /// Proposed radius change when the lane came back nearly empty (or
    /// overwhelmingly full). `nil` hides the banner.
    public private(set) var radiusSuggestion: FeedRadiusSuggestion?

    /// Session-scoped dismissal, re-armed whenever the radius changes —
    /// RN `useRadiusSuggestion.ts:117-122`.
    private var radiusSuggestionDismissed = false
    /// True once the current query's posts have loaded. The banner counts real
    /// posts, never the empty list of a load that is still running or failed.
    private var postsLoaded = false

    /// Locality name surfaced on the empty state. Set from the loaded
    /// first post or a backend hint.
    public private(set) var scopeLabel: String?
    /// No area was searched (none chosen, no location, no home or saved place): the empty state asks for one.
    public private(set) var needsArea = false

    /// True while a next-page fetch is in flight (footer spinner).
    public private(set) var isLoadingMore = false

    /// A failed next page keeps the current rows and offers an explicit retry.
    public private(set) var loadMoreError: String?

    /// The context bar uses the same successful area read as the feed.
    var onAreaResolved: (@MainActor (ViewingLocationDTO?) -> Void)?
    /// Where the server looked when no area was given ("Near Camas, WA"), or nil.
    var onFallbackArea: (@MainActor (String?) -> Void)?

    /// Transient banner text — mirrors RN's `showToast` calls. A new message
    /// drops the last one's button.
    public var toastMessage: String? {
        didSet { toastAction = nil }
    }

    /// The toast's button ("View", "Undo"), set with its message by `showToast`.
    public private(set) var toastAction: PulseFeedToastAction?

    /// The post the Repost chooser is open for (contract §2).
    public var repostChooser: PulseRepostTarget?

    /// "Repost with your words" picked: the composer is open with this post quoted (contract §8).
    public var quoteDraft: PulseComposeQuote?

    /// The post whose overflow menu is open, if any.
    public var overflowPostId: String?

    /// The post awaiting a report-reason pick, if any.
    public var reportingPostId: String?

    /// The post awaiting delete confirmation, if any.
    public var deletingPostId: String?

    /// The post whose author is awaiting mute confirmation, if any.
    public var mutingPostId: String?

    /// The asker's Ask awaiting "Close this question?", if any (Pulse S7).
    public var closingAskPostId: String?

    /// True while the preferences sheet is presented.
    public var showsPreferences = false

    /// Top-bar search query — filters the loaded rows client-side.
    public var searchText: String = "" {
        didSet { if searchText != oldValue { rebuildLoadedState() } }
    }

    private let api: APIClient
    private let locationProvider: any LocationProviding
    private let logger = Logger(label: "app.pantopus.ios.PulseFeed")
    /// Optional fixed coordinates (tests / previews). When nil, fetch
    /// resolves the device location before hitting the feed API.
    private let latitude: Double?
    private let longitude: Double?
    /// Caller-supplied viewer id (tests / previews). When nil the VM falls
    /// back to the signed-in session.
    private let explicitViewerId: String?
    /// Signed-in user id — gates delete / mark-solved / report per RN.
    private var viewerId: String? {
        if let explicitViewerId, !explicitViewerId.isEmpty { return explicitViewerId }
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    private var resolvedLatitude: Double?
    private var resolvedLongitude: Double?
    /// How long "Set an area" keeps looking for a slow first fix, in the background, once a read has given up on it.
    private static let lateFixSeconds: TimeInterval = 30
    @ObservationIgnored private var lateFix: Task<Void, Never>?
    /// Reads the area chosen in the Nearby context bar and the viewer's homes (`GET /api/location`).
    private let areaRead: @MainActor () async throws -> ViewingLocationPayload
    /// The screen store (Instant Screens): reopening Pulse shows the stored
    /// first page for the area at once; it is re-read once out of date.
    private let store: ScreenStore
    /// The chosen area comes from the store too (not an injected reader), so
    /// a reopened sheet can resolve it without waiting.
    private let readsAreaFromStore: Bool
    /// The area the last first-page fetch used; later pages reuse it.
    private var lastArea: FeedArea?
    /// Identity of the query that produced the visible rows and cursor.
    private var lastQuery: FeedQuery?
    private var loadedItems: [FeedPostDTO] = []
    /// Taps shown at once that the server hasn't confirmed yet, per post.
    private var pendingActions: [String: Set<PulsePendingAction>] = [:]
    private var actionRevision = 0
    /// A quiet refresh that found new posts while the reader is further down
    /// holds its page here, behind the "N new posts" pill (Instant Screens).
    private var pendingFirstPage: PendingFirstPage?
    /// New posts waiting behind the pill; 0 hides it.
    public private(set) var newPostsCount = 0
    /// The list shows what the server holds now: the last read reached it (not
    /// a copy kept from before, nor a refresh that failed) and no new posts
    /// wait behind the pill. Only then has the feed been seen.
    public var showsCurrentPosts: Bool {
        listIsCurrent && newPostsCount == 0
    }

    private var listIsCurrent = false
    /// Set by the list: its first card is on screen.
    public var isReadingAtTop = true
    /// The post the reader scrolled to the top of the list, and whether they are at the list's top instead: a fold
    /// or a turn of the iPhone Duo puts up a new feed screen for this model (the Nearby tab keeps it), which opens
    /// the list there. Not observed: they change as the list scrolls.
    @ObservationIgnored var readingPostId: String?
    @ObservationIgnored var readsFeedTop = true
    /// The feed's screens: a fold or a turn of the iPhone Duo moves the feed between one stack and two columns
    /// (`PulseTabRoot` says when), beside an open post or under it.
    let screens = PulseScreenRebuilds()
    /// The last `load()` ran to its end (a screen that leaves mid-read cancels it).
    @ObservationIgnored private var lastLoadFinished = false

    private struct PendingFirstPage {
        let response: FeedResponse
        let area: FeedArea
        let query: FeedQuery
        let viewingLocation: ViewingLocationDTO?
    }

    private var isLoading = false
    /// Bumped per fetch; only the latest fetch's response is applied, so a
    /// filter tapped while a load is in flight still takes effect.
    private var fetchGeneration = 0
    private var hasMore = false
    private var nextCursorCreatedAt: String?
    private var nextCursorId: String?
    private var nextCursorRankBucket: Int?
    /// Pages in a row one scroll reads while none adds a post to show.
    private static let quietPageLimit = 10

    /// Optimistic per-post state layered over `loadedItems`.
    private var overrides: [String: PulsePostOverride] = [:]
    /// Posts removed client-side (deleted / dismissed), on every surface: a
    /// deleted post is gone from Connections too, and Nearby keeps it gone
    /// after a trip there. Hides live in `moderation` instead — they are app-wide.
    private var removedPostIds: Set<String> = []
    /// Those whose own page took them out: it closes itself, or says that the post is gone.
    private var goneOnOwnPage: Set<String> = []
    /// Each post hidden here, where it was and in which list, so Undo puts it back in its place even after a
    /// read dropped it.
    private var hiddenRows: [String: HiddenRow] = [:]

    private struct HiddenRow {
        let post: FeedPostDTO
        let index: Int
        let query: FeedQuery?
    }

    /// App-wide mute / hide layer shared by every feed surface, mirroring
    /// RN's `PantopusProvider` (`mutedEntities` + `hiddenPostIds`).
    private let moderation: FeedModerationStore

    init(
        api: APIClient = .shared,
        surface: FeedSurface = .pulse,
        latitude: Double? = nil,
        longitude: Double? = nil,
        viewerId: String? = nil,
        locationProvider: any LocationProviding = DeviceLocationProvider.shared,
        moderation: FeedModerationStore = .shared,
        areaRead: (@MainActor () async throws -> ViewingLocationPayload)? = nil
    ) {
        self.api = api
        self.surface = surface
        self.latitude = latitude
        self.longitude = longitude
        self.locationProvider = locationProvider
        explicitViewerId = viewerId
        self.moderation = moderation
        let store = ScreenStore.store(for: api)
        self.store = store
        readsAreaFromStore = areaRead == nil
        self.areaRead = areaRead ?? {
            try await store.load(
                ViewingLocationEndpoints.current(),
                as: ViewingLocationPayload.self,
                kind: .you,
                topics: [ScreenTopic.profileMe]
            ).value
        }
    }

    /// The screen showing now was rebuilt by a fold or a turn, with the posts already read: it reads nothing again.
    /// Coming back to the feed later reads what is out of date, as before.
    var showsRebuiltScreen: Bool {
        lastLoadFinished && screens.isRebuilding
    }

    /// First-time load. Refetches when still empty so a location fix can
    /// populate the feed after permissions are granted.
    public func load() async {
        lastLoadFinished = false
        defer { lastLoadFinished = !Task.isCancelled }
        if case .loaded = state {
            // Coming back: a quiet re-read once the first page is out of date
            // (Nearby: 2 minutes, or marked); new posts wait behind the pill.
            if let query = lastQuery, store.peek(feedEndpoint(query), as: FeedResponse.self)?.isFresh == true { return }
            await fetch()
            return
        }
        showStoredFirstPage()
        await fetch()
    }

    /// Pull-to-refresh / retry.
    public func refresh() async {
        await fetch(force: true)
    }

    /// Back in the app on "Set an area": a fix may be ready now, or location may have come on in Settings. Reads again,
    /// as coming back to the tab does, and looks for the full time again.
    func cameBackToApp() async {
        guard needsArea else { return }
        stopLookingForFix()
        await load()
    }

    /// Nearby ↔ Connections toggle. Clears the chip filter like RN's
    /// `handleSurfaceChange` (`useFeedData.ts:228-233`).
    public func selectSurface(_ next: FeedSurface) async {
        guard next != surface else { return }
        surface = next
        activeIntent = .all
        // Leaving Nearby clears the topic lane — topics are Nearby-only
        // (RN `useFeedFiltering.ts:24-27`).
        if next != .pulse { activeTopic = nil }
        loadedItems = []
        postsLoaded = false
        radiusSuggestion = nil
        overrides = [:]
        state = .loading
        await fetch()
    }

    /// Chip-row tap. `all` clears the filter and the FAB pre-fill.
    public func selectIntent(_ intent: PulseIntent) async {
        guard intent != activeIntent else { return }
        activeIntent = intent
        await fetch()
    }

    /// Topic-chip tap. Passing `nil` (or re-tapping the active chip)
    /// exits the lane. Entering or leaving resets the post-type filter
    /// and the sports mode — RN `useFeedFiltering.ts:29-42`.
    public func selectTopic(_ topic: PulseTopic?) async {
        guard topic != activeTopic else { return }
        activeTopic = topic
        activeIntent = .all
        sportsMode = .forYou
        eventKey = nil
        if topic == .sports, activeSportsEvents.isEmpty {
            await loadActiveSportsEvents()
        }
        await fetch()
    }

    /// Sports mode-chip tap.
    public func selectSportsMode(_ mode: PulseSportsMode) async {
        guard mode != sportsMode else { return }
        sportsMode = mode
        await fetch()
    }

    /// "See threads" on the active-event module — pins the lane to that
    /// event and switches to the `event` mode.
    public func selectSportsEvent(eventKey key: String) async {
        eventKey = key
        sportsMode = .event
        await fetch()
    }

    /// Read `GET /api/sports/active-events`. Optional: a failure just
    /// hides the event chip and the module.
    public func loadActiveSportsEvents() async {
        let response: ActiveSportsEventsResponse? = try? await api.request(
            SportsEndpoints.activeEvents()
        )
        activeSportsEvents = response?.events ?? []
        primarySportsEvent = response?.primaryEvent ?? activeSportsEvents.first
    }

    /// Dismiss the radius-suggestion banner for this radius.
    public func dismissRadiusSuggestion() {
        radiusSuggestionDismissed = true
        radiusSuggestion = nil
    }

    /// Recompute the banner from the last page size. Called after every
    /// fetch and whenever the viewing radius changes.
    private func recomputeRadiusSuggestion() {
        // A quiet topic says so itself (Pulse S4); a wider area is no answer
        // for one topic, so only every topic (and the Sports lane) suggests it.
        let topicAllowsSuggestion = activeTopic == nil || activeTopic == .sports
        guard surface == .pulse, !radiusSuggestionDismissed, postsLoaded, topicAllowsSuggestion else {
            radiusSuggestion = nil
            return
        }
        radiusSuggestion = FeedRadiusSuggestion.compute(
            currentRadius: viewingRadiusMiles,
            itemCount: loadedItems.count
        )
    }

    /// Infinite scroll — call from the last visible row's `onAppear`.
    public func loadMoreIfNeeded(rowId: String) async {
        guard hasMore, !isLoading, !isLoadingMore, loadMoreError == nil else { return }
        guard case let .loaded(rows) = state, rows.last?.id == rowId else { return }
        await fetchNextPage()
    }

    public func retryLoadMore() async {
        guard hasMore, !isLoading, !isLoadingMore else { return }
        await fetchNextPage()
    }

    /// The list's end may ask for the next page: there is one, nothing is
    /// being read, and the last page didn't fail. Not while searching, which
    /// filters the posts already read.
    var canLoadMore: Bool {
        hasMore && !isLoading && !isLoadingMore && loadMoreError == nil
            && searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Changes with each page's cursor, so the list's end asks again after every page.
    var loadMoreKey: String {
        "\(nextCursorCreatedAt ?? "")|\(nextCursorId ?? "")"
    }

    /// The list's end came on screen: the last row's own ask can be held off
    /// by a refresh (or its page dropped by one), and nothing asks again.
    func loadMoreAtEnd() async {
        guard canLoadMore, case .loaded = state else { return }
        await fetchNextPage()
    }

    /// Going on an Event. Optimistically toggles the per-post
    /// `userHasReacted` flag + going count, then hits
    /// `POST /api/posts/:id/like`. Rolls back on failure.
    public func tapReaction(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }),
              PostReactionKind(postType: item.postType) == .going,
              beginAction(.reaction, postId: postId) else { return }
        let current = effectiveHasReacted(item)
        let currentCount = effectiveLikeCount(item)
        let toggled = !current
        overrides[postId, default: PulsePostOverride()].hasReacted = toggled
        overrides[postId, default: PulsePostOverride()].likeCount = max(0, currentCount + (toggled ? 1 : -1))
        rebuildLoadedState()
        defer {
            finishAction(.reaction, postId: postId)
            rebuildLoadedState()
        }

        do {
            let response = try await api.request(
                PostsEndpoints.toggleLike(id: postId, liked: toggled),
                as: PostLikeResponse.self
            )
            overrides[postId, default: PulsePostOverride()].hasReacted = response.liked
            overrides[postId, default: PulsePostOverride()].likeCount = response.likeCount
            store.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(postId)])
        } catch {
            overrides[postId, default: PulsePostOverride()].hasReacted = current
            overrides[postId, default: PulsePostOverride()].likeCount = currentCount
            toastMessage = "Couldn't update your reaction."
        }
    }

    /// An emoji picked on a post's card (every post but an Event): sets it,
    /// switches to it, or takes it away when it's already the viewer's. Shown
    /// at once, sent as `{"reaction": …}`, then the server's counts replace
    /// the guess; rolled back on failure. Taps wait while one is on its way.
    public func pickReaction(postId: String, emoji: PostReactionEmoji) async {
        guard let item = loadedItems.first(where: { $0.id == postId }), !item.isSeeded,
              PostReactionKind(postType: item.postType) == .emoji,
              beginAction(.reaction, postId: postId) else { return }
        let before = effectiveReactions(item)
        let wanted = before.request(picking: emoji)
        let shown = before.setting(wanted)
        overrides[postId, default: PulsePostOverride()].reactions = shown
        rebuildLoadedState()
        defer {
            finishAction(.reaction, postId: postId)
            rebuildLoadedState()
        }

        do {
            let response = try await api.request(
                PostsEndpoints.setReaction(id: postId, reaction: wanted),
                as: PostLikeResponse.self
            )
            overrides[postId, default: PulsePostOverride()].reactions = shown.confirmed(by: response)
            store.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(postId)])
        } catch {
            overrides[postId, default: PulsePostOverride()].reactions = before
            toastMessage = "Couldn't update your reaction."
        }
    }

    // MARK: - Overflow actions

    /// Public web URL handed to the system share sheet.
    public func shareURL(postId: String) -> URL? {
        guard loadedItems.first(where: { $0.id == postId })?.canShareExternally == true else { return nil }
        return URL(string: "https://www.pantopus.com/posts/\(postId)")
    }

    private var preparingShares: Set<String> = []

    /// A saved feed card may predate an audience change. Check before exposing its URL to another app.
    public func authorizeShare(postId: String) async -> URL? {
        guard shareURL(postId: postId) != nil, let actor = viewerId,
              preparingShares.insert(postId).inserted else { return nil }
        let sessionId = AuthManager.shared.sessionId
        defer { preparingShares.remove(postId) }
        do {
            let response: PostShareResponse = try await api.request(PostsEndpoints.share(id: postId, checkOnly: true))
            guard response.canShare == true, !Task.isCancelled, viewerId == actor,
                  sessionId == AuthManager.shared.sessionId else { return nil }
            return shareURL(postId: postId)
        } catch {
            toastMessage = "Couldn't share this post. Try again."
            return nil
        }
    }

    /// `POST /api/posts/:id/save` — optimistic Save toggle with rollback
    /// (RN `useFeedData.ts:126`). "Saved." offers View, which opens My posts
    /// on the Saved tab (PULSEREPOST contract §5).
    public func toggleSave(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }),
              beginAction(.save, postId: postId) else { return }
        let original = effectiveIsSaved(item)
        overrides[postId, default: PulsePostOverride()].isSaved = !original
        rebuildLoadedState()
        defer {
            finishAction(.save, postId: postId)
            rebuildLoadedState()
        }
        do {
            let response = try await api.request(
                PostsEndpoints.toggleSave(id: postId, saved: !original),
                as: PostSaveResponse.self
            )
            overrides[postId, default: PulsePostOverride()].isSaved = response.saved
            store.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(postId)])
            if response.saved {
                showToast("Saved.", action: .viewSaved)
            } else {
                toastMessage = "Removed from Saved."
            }
        } catch {
            overrides[postId, default: PulsePostOverride()].isSaved = original
            toastMessage = "Couldn't update Saved. Try again."
        }
    }

    /// `POST /api/posts/:id/share` with `shareType: "repost"` — optimistic
    /// toggle + count, rolled back on failure (RN `useFeedData.ts:140`). The
    /// card stays where it is; its "reposted" line gains or loses "You" at
    /// once (PULSEREPOST contract §1). Reached from the Repost chooser.
    public func toggleRepost(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }),
              beginAction(.repost, postId: postId) else { return }
        let original = effectiveIsReposted(item)
        let originalCount = effectiveShareCount(item)
        overrides[postId, default: PulsePostOverride()].isReposted = !original
        overrides[postId, default: PulsePostOverride()].shareCount = max(0, originalCount + (original ? -1 : 1))
        rebuildLoadedState()
        defer {
            finishAction(.repost, postId: postId)
            rebuildLoadedState()
        }
        do {
            let response = try await api.request(
                PostsEndpoints.share(id: postId, shareType: "repost", reposted: !original),
                as: PostShareResponse.self
            )
            let reposted = response.reposted ?? !original
            overrides[postId, default: PulsePostOverride()].isReposted = reposted
            overrides[postId, default: PulsePostOverride()].shareCount = response.shareCount ?? originalCount
            store.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(postId)])
            toastMessage = reposted ? Self.repostedToast : "Repost removed."
        } catch {
            overrides[postId, default: PulsePostOverride()].isReposted = original
            overrides[postId, default: PulsePostOverride()].shareCount = originalCount
            toastMessage = "Could not update repost."
        }
    }

    /// Contract §1's words after a repost.
    static let repostedToast = "Reposted. Your connections see it, and it's on your profile."

    /// A toast with a button.
    private func showToast(_ text: String, action: PulseFeedToastAction) {
        toastMessage = text
        toastAction = action
    }

    /// ↻ on a card, or Repost in its ⋯ menu: the Repost chooser opens (contract §2).
    public func openRepostChooser(postId: String) {
        guard let item = loadedItems.first(where: { $0.id == postId }), !item.isSeeded else { return }
        repostChooser = PulseRepostTarget(postId: postId, isReposted: effectiveIsReposted(item))
    }

    /// "Repost with your words": the composer opens over the feed with this post quoted (contract §8).
    public func beginQuote(postId: String) {
        quoteDraft = quote(for: postId)
    }

    /// The quote "Repost with your words" opens the composer with; nil once the post has left the list.
    public func quote(for postId: String) -> PulseComposeQuote? {
        guard let item = loadedItems.first(where: { $0.id == postId }) else { return nil }
        return PulseComposeQuote(card: PulseQuotedCard(post: item))
    }

    private func beginAction(_ action: PulsePendingAction, postId: String) -> Bool {
        guard pendingActions[postId, default: []].insert(action).inserted else { return false }
        actionRevision += 1
        return true
    }

    private func finishAction(_ action: PulsePendingAction, postId: String) {
        pendingActions[postId]?.remove(action)
        actionRevision += 1
    }

    /// A confirmed read replaces settled action values; an older read cannot undo a newer tap.
    private func reconcileActions(_ posts: [FeedPostDTO], revision: Int, confirmed: Bool) {
        guard confirmed, revision == actionRevision else { return }
        for post in posts where pendingActions[post.id, default: []].isEmpty {
            guard var value = overrides[post.id] else { continue }
            value.hasReacted = nil
            value.likeCount = nil
            value.reactions = nil
            value.isSaved = nil
            value.isReposted = nil
            value.shareCount = nil
            value.commentCount = nil
            overrides[post.id] = value
        }
    }

    /// A post changed on its own page: its row takes the new values where it
    /// is, or leaves; the rest of the list and the reader's place stay. A read
    /// that started before the change can't put the old values back.
    func apply(_ change: PulsePostChange) {
        if change.removed {
            removedPostIds.insert(change.postId)
            goneOnOwnPage.insert(change.postId)
        }
        var value = overrides[change.postId, default: PulsePostOverride()]
        if let isGoing = change.isGoing { value.hasReacted = isGoing }
        if let goingCount = change.goingCount { value.likeCount = goingCount }
        if let reactions = change.reactions { value.reactions = reactions }
        if let isSaved = change.isSaved { value.isSaved = isSaved }
        if let isReposted = change.isReposted { value.isReposted = isReposted }
        if let shareCount = change.shareCount { value.shareCount = shareCount }
        if let commentCount = change.commentCount { value.commentCount = commentCount }
        overrides[change.postId] = value
        actionRevision += 1
        rebuildLoadedState()
    }

    /// What was done to a post on its card here, for the same post open beside the list (`FeedBesidePost`).
    func cardActions(on postId: String) -> PulseCardActions {
        let value = overrides[postId]
        let item = loadedItems.first { $0.id == postId }
        return PulseCardActions(
            isTakenOff: !goneOnOwnPage.contains(postId) && item.map { !isVisible($0) } == true,
            isSending: !pendingActions[postId, default: []].isEmpty,
            isSolved: value?.isSolved == true,
            isKeptOpen: value?.keptOpen == true,
            own: PulseCardActions.Own(
                hasReacted: value?.hasReacted ?? item?.userHasLiked ?? false,
                reactions: value?.reactions ?? item?.emojiReactions,
                isSaved: value?.isSaved ?? item?.userHasSaved ?? false,
                isReposted: value?.isReposted ?? item?.userHasReposted ?? false
            )
        )
    }

    /// Records the external share once the system sheet was used —
    /// count bump only, never surfaced (RN `useFeedData.ts:173`).
    public func recordShare(postId: String, sessionId: String?) async {
        guard sessionId == AuthManager.shared.sessionId, viewerId != nil else { return }
        do {
            _ = try await api.request(
                PostsEndpoints.share(id: postId, shareType: "external"),
                as: PostShareResponse.self
            )
        } catch {
            logger.warning("Share record failed: \(error)")
        }
    }

    /// `POST /api/posts/hide/:id` — drops the row immediately, restores it
    /// if the call fails. The hide is recorded app-wide (RN's
    /// `addHiddenPost`), so the post stays gone on every other surface too.
    /// "Post hidden." offers Undo (PULSEREPOST contract §6).
    public func hidePost(postId: String) async {
        rememberHiddenRow(postId)
        moderation.addHiddenPost(postId)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                FeedActionsEndpoints.hidePost(id: postId),
                as: PostActionAckResponse.self
            )
            showToast("Post hidden.", action: .undoHide(postId: postId))
            await refreshSavedOpeningPage()
        } catch {
            toastMessage = "Couldn't hide that post."
            putBackHiddenRow(postId)
        }
    }

    /// Undo on "Post hidden." (and on "Not helpful here"'s toast):
    /// `DELETE /api/posts/hide/:id`, then the post leaves the app's hidden
    /// list and its card goes back where it was. An older server's 404 is a
    /// failure like any other (contract §6).
    public func undoHide(postId: String) async {
        do {
            _ = try await api.request(FeedActionsEndpoints.unhidePost(id: postId), as: PostActionAckResponse.self)
        } catch {
            toastMessage = "Couldn't undo. Try again."
            return
        }
        moderation.removeHiddenPost(postId)
        if let hidden = hiddenRows.removeValue(forKey: postId), hidden.query == lastQuery,
           !loadedItems.contains(where: { $0.id == postId }) {
            // A read of the same list since the hide no longer lists it: back in its old place.
            loadedItems.insert(hidden.post, at: min(hidden.index, loadedItems.count))
        }
        rebuildLoadedState()
        await refreshSavedOpeningPage()
    }

    private func rememberHiddenRow(_ postId: String) {
        guard let index = loadedItems.firstIndex(where: { $0.id == postId }) else { return }
        hiddenRows[postId] = HiddenRow(post: loadedItems[index], index: index, query: lastQuery)
    }

    /// `POST /api/posts/:id/not-helpful`. A newer server also hides the post
    /// for the viewer (`hidden: true`): the card leaves at once, as Hide's
    /// does, and the toast offers Undo (the flag stays). An older server
    /// only records the flag: the card comes back where it was
    /// (PULSEREPOST contract §7), as it does when the call fails.
    public func markNotHelpful(postId: String) async {
        rememberHiddenRow(postId)
        moderation.addHiddenPost(postId)
        rebuildLoadedState()
        do {
            let response = try await api.request(
                FeedActionsEndpoints.notHelpful(id: postId, surface: surface.moderationSurface),
                as: FeedNotHelpfulResponse.self
            )
            guard response.hidden == true else {
                putBackHiddenRow(postId)
                toastMessage = "Thanks for telling us."
                return
            }
            showToast("Thanks. You won't see this post again.", action: .undoHide(postId: postId))
            await refreshSavedOpeningPage()
        } catch {
            putBackHiddenRow(postId)
            toastMessage = "Couldn't send that feedback."
        }
    }

    /// A removal the server didn't keep: the card shows where it was.
    private func putBackHiddenRow(_ postId: String) {
        moderation.removeHiddenPost(postId)
        hiddenRows[postId] = nil
        rebuildLoadedState()
    }

    /// `PATCH /api/posts/:id/solve` — author-only (RN
    /// `useFeedData.ts:202`).
    public func markSolved(postId: String) async {
        do {
            _ = try await api.request(
                FeedActionsEndpoints.solve(id: postId),
                as: FeedSolveResponse.self
            )
            overrides[postId, default: PulsePostOverride()].isSolved = true
            toastMessage = "Marked as solved."
            rebuildLoadedState()
        } catch {
            toastMessage = "Couldn't mark that solved."
        }
    }

    /// `POST /api/posts/seeded/:factId/dismiss` — optimistic removal
    /// (RN `useFeedData.ts:194`).
    public func dismissSeededFact(factId: String) async {
        removedPostIds.insert(factId)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                FeedActionsEndpoints.dismissSeededFact(factId: factId),
                as: FeedSeededDismissResponse.self
            )
            await refreshSavedOpeningPage()
        } catch {
            removedPostIds.remove(factId)
            toastMessage = "Couldn't dismiss that suggestion. Try again."
            rebuildLoadedState()
        }
    }

    /// `POST /api/posts/mute` — mutes the post's author (user or business)
    /// and strips every one of their rows from the visible list.
    public func muteAuthor(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }) else { return }
        let entityType: FeedMuteEntityType = item.businessAuthorId != nil ? .business : .user
        guard let entityId = item.businessAuthorId ?? item.userId else { return }
        let name = item.creator?.displayName ?? "this author"
        // App-wide: RN's `addMute` lives on the provider, so the author is
        // filtered on every surface, not just this one.
        moderation.addMute(entityType: entityType, entityId: entityId)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                FeedActionsEndpoints.mute(entityType: entityType, entityId: entityId),
                as: PostActionAckResponse.self
            )
            toastMessage = "Muted \(name)."
            await refreshSavedOpeningPage()
        } catch {
            moderation.removeMute(entityType: entityType, entityId: entityId)
            toastMessage = "Couldn't mute \(name)."
            rebuildLoadedState()
        }
    }

    /// `POST /api/posts/mute/topic` — mutes the post's type on this
    /// surface and strips matching rows straight away.
    public func muteTopic(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }),
              let postType = item.postType, !postType.isEmpty, PulseIntent.knows(postType: postType) else { return }
        let label = PulseIntent.from(postType: postType).cardChipLabel
        let targetSurface = surface
        moderation.addPostTypeMute(postType, surface: targetSurface.backendSurface)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                FeedActionsEndpoints.muteTopic(postType: postType, surface: targetSurface.backendSurface),
                as: PostActionAckResponse.self
            )
            toastMessage = "Muted \(label) on \(targetSurface.toggleLabel)."
            await refreshSavedOpeningPage()
        } catch {
            moderation.removePostTypeMute(postType, surface: targetSurface.backendSurface)
            toastMessage = "Couldn't mute \(label)."
            rebuildLoadedState()
        }
    }

    /// "Mute this topic": `POST /api/posts/mute/topic` `{ topic }`. No area ids
    /// exist before Pulse S5, so the mute is everywhere (contract §2.9). The
    /// topic's posts leave every feed at once (app-wide, like an author mute);
    /// Pulse preferences undo it.
    public func mutePulseTopic(postId: String) async {
        guard let item = loadedItems.first(where: { $0.id == postId }),
              let topic = PulseTopic(stored: item.topic) else { return }
        moderation.addTopicMute(topic.rawValue)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                FeedActionsEndpoints.mutePulseTopic(topic.rawValue, areaId: nil),
                as: PostActionAckResponse.self
            )
            toastMessage = "\(topic.label) muted."
            await refreshSavedOpeningPage()
        } catch {
            moderation.removeTopicMute(topic.rawValue)
            toastMessage = "Couldn't mute \(topic.label)."
            rebuildLoadedState()
        }
    }

    /// After a hide, a mute, a delete or a suggestion dismissal: saved pages still hold those posts, so
    /// they read again when next opened, and the page Pulse opens on (every
    /// topic and type) is read again now, so a relaunch never shows them
    /// from the saved copy, offline included (the hide and mute lists are
    /// this launch's only). The rows on screen stay as they are.
    private func refreshSavedOpeningPage() async {
        store.markStale(topics: [ScreenTopic.posts])
        guard let area = lastArea else { return }
        let opening = FeedQuery(
            surface: surface.backendSurface,
            area: area,
            postType: nil,
            topic: nil,
            sportsMode: nil,
            eventKey: nil
        )
        _ = try? await store.load(
            feedEndpoint(opening),
            as: FeedResponse.self,
            kind: .nearby,
            topics: [ScreenTopic.posts],
            force: true
        )
    }

    /// "Keep open 7 more days" on the asker's own open Ask (contract §2.12):
    /// once; the card keeps its place and the Ask its replies.
    public func keepAskOpen(postId: String) async {
        do {
            let response: PulseAskActionResponse = try await api.request(PulseEndpoints.keepAskOpen(postId: postId))
            overrides[postId, default: PulsePostOverride()].keptOpen = true
            if let endsAt = response.postStatus?.endsAt {
                overrides[postId, default: PulsePostOverride()].expiresAt = endsAt
            }
            toastMessage = "Kept open for 7 more days."
        } catch {
            // Already kept open (another device, an earlier tap): the option goes away.
            if Self.serverCode(error) == "ALREADY_KEPT_OPEN" {
                overrides[postId, default: PulsePostOverride()].keptOpen = true
            }
            toastMessage = (error as? APIError)?.errorDescription ?? "Couldn't keep it open."
        }
        rebuildLoadedState()
    }

    /// "Close" on the asker's own open Ask, after "Close this question?"
    /// (contract §2.12): it ends and leaves Pulse; My posts can restore it.
    public func closeAsk(postId: String) async {
        do {
            _ = try await api.request(PulseEndpoints.closeAsk(postId: postId), as: PulseAskActionResponse.self)
            removedPostIds.insert(postId)
            rebuildLoadedState()
            toastMessage = "Question closed."
            // My posts lists it under Archived; the saved feed pages still hold it.
            PulsePostsRefresh.notifyPostsDidChange()
        } catch {
            toastMessage = (error as? APIError)?.errorDescription ?? "Couldn't close it."
        }
    }

    /// The server's `code` for a refused request, when it sent one.
    private static func serverCode(_ error: any Error) -> String? {
        guard case let .clientError(_, body) = error as? APIError else { return nil }
        return APIError.code(in: body)
    }

    /// `POST /api/posts/:id/report` — one of the `reportPostSchema`
    /// reasons (`backend/routes/posts.js:3168`).
    public func reportPost(postId: String, reason: String) async {
        do {
            _ = try await api.request(
                PostsEndpoints.report(id: postId, reason: reason),
                as: PostActionAckResponse.self
            )
            toastMessage = "Report sent. We'll review it shortly."
        } catch {
            toastMessage = "Couldn't send that report."
        }
    }

    /// The host's own plan post opens its plan on the Plans tab, where Change
    /// and Cancel tell everyone (the `/plans/<id>` link path).
    public func openPlan(postId: String) {
        DeepLinkRouter.shared.handle(path: "/plans/\(postId)")
    }

    /// `DELETE /api/posts/:id` — author-only, optimistic removal with
    /// rollback (RN `useFeedData.ts:209`).
    public func deletePost(postId: String) async {
        removedPostIds.insert(postId)
        rebuildLoadedState()
        do {
            _ = try await api.request(
                PostsEndpoints.deletePost(id: postId),
                as: PostActionAckResponse.self
            )
            await refreshSavedOpeningPage()
        } catch {
            removedPostIds.remove(postId)
            toastMessage = "Could not delete post."
            rebuildLoadedState()
        }
    }

    // MARK: - Fetch

    private func fetch(force: Bool = false) async {
        fetchGeneration += 1
        let generation = fetchGeneration
        isLoadingMore = false
        loadMoreError = nil
        isLoading = true
        defer { if generation == fetchGeneration { isLoading = false } }
        if case .loaded = state {} else { state = .loading }
        var areaResolved = false
        do {
            let (area, viewingLocation) = try await resolvedArea()
            guard generation == fetchGeneration else { return }
            areaResolved = true
            if surface == .pulse {
                viewingRadiusMiles = area.radiusMiles ?? 100
                onAreaResolved?(viewingLocation)
            }
            let query = makeQuery(area: area)
            if query != lastQuery {
                // A changed filter or area cannot retain the old query's
                // rows or cursor if its first page fails.
                loadedItems = []
                postsLoaded = false
                radiusSuggestion = nil
                applyPagination(nil)
                lastArea = nil
                lastQuery = nil
                state = .loading
            }
            // The first page is a store entry (Nearby: 2 minutes); later pages are not.
            let revision = actionRevision
            let snapshot = try await store.load(
                feedEndpoint(query),
                as: FeedResponse.self,
                kind: .nearby,
                topics: [ScreenTopic.posts],
                force: force
            )
            let response = snapshot.value
            let confirmed = snapshot.isFresh && !snapshot.refreshFailed
            // A newer fetch (e.g. a filter tapped meanwhile) owns the list.
            guard generation == fetchGeneration else { return }
            listIsCurrent = confirmed
            // New posts never move what someone is reading: below the top they
            // wait behind the pill; at the top (or on a pull) they slide in.
            if !force, !isReadingAtTop, case .loaded = state, query == lastQuery {
                let known = Set(loadedItems.map(\.id))
                let fresh = response.posts.filter { !known.contains($0.id) }.count
                if fresh > 0 {
                    pendingFirstPage = PendingFirstPage(response: response, area: area, query: query, viewingLocation: viewingLocation)
                    newPostsCount = fresh
                    return
                }
                // Nothing new: the rows on screen change in place.
                updateRowsInPlace(from: response, revision: revision, confirmed: confirmed)
                return
            }
            pendingFirstPage = nil
            newPostsCount = 0
            reconcileActions(response.posts, revision: revision, confirmed: confirmed)
            applyFirstPage(response, area: area, query: query, viewingLocation: viewingLocation)
            await readPastEmptyFirstPage()
        } catch is CancellationError {
            return
        } catch {
            guard generation == fetchGeneration else { return }
            listIsCurrent = false
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load posts."
            if areaResolved, case .loaded = state {
                // Keep the posts on screen; a failed refresh only toasts.
                toastMessage = message
            } else {
                loadedItems = []
                postsLoaded = false
                applyPagination(nil)
                lastArea = nil
                lastQuery = nil
                radiusSuggestion = nil
                state = .error(message: message)
            }
        }
    }

    /// A quiet re-read that found nothing new while the reader is down the
    /// list: the rows on screen take the server's counts and edits in place,
    /// and the older pages below stay. A row above the fresh page's last one
    /// that it no longer lists (deleted, hidden or moderated since) leaves.
    private func updateRowsInPlace(from response: FeedResponse, revision: Int, confirmed: Bool) {
        let refreshed = Dictionary(response.posts.map { ($0.id, $0) }) { first, _ in first }
        reconcileActions(response.posts, revision: revision, confirmed: confirmed)
        let lastListed = loadedItems.lastIndex { refreshed[$0.id] != nil } ?? -1
        loadedItems = loadedItems.enumerated().compactMap { index, post in
            refreshed[post.id] ?? (index < lastListed ? nil : post)
        }
        seedPostDetails(response.posts)
        rebuildLoadedState()
    }

    private func makeQuery(area: FeedArea) -> FeedQuery {
        FeedQuery(
            surface: surface.backendSurface,
            area: area,
            postType: isInSportsLane ? nil : activeIntent.postType,
            topic: topicQueryValue,
            sportsMode: isInSportsLane ? sportsMode.rawValue : nil,
            eventKey: isInSportsLane ? resolvedEventKey : nil
        )
    }

    /// Nothing to show yet while the server says there is more (a short page
    /// as it skips a long run of filtered posts): read on rather than calling
    /// the area empty.
    private func readPastEmptyFirstPage() async {
        guard hasMore, !loadedItems.contains(where: isVisible) else { return }
        state = .loading
        await fetchNextPage()
    }

    /// The query's first page, or (with a cursor) the page after it.
    private func feedEndpoint(
        _ query: FeedQuery,
        cursorCreatedAt: String? = nil,
        cursorId: String? = nil,
        cursorRankBucket: Int? = nil
    ) -> Endpoint {
        PostsEndpoints.feed(
            surface: query.surface,
            latitude: query.area.latitude,
            longitude: query.area.longitude,
            radiusMiles: query.area.radiusMiles,
            postType: query.postType,
            limit: 20,
            cursorCreatedAt: cursorCreatedAt,
            cursorId: cursorId,
            cursorRankBucket: cursorRankBucket,
            topic: query.topic,
            sportsMode: query.sportsMode,
            eventKey: query.eventKey
        )
    }

    /// Each card stands in for its post's detail until that read answers
    /// (a post opened from the feed shows at once; Instant Screens).
    private func seedPostDetails(_ posts: [FeedPostDTO]) {
        for post in posts where post.userId != nil {
            store.seed(post, for: PostsEndpoints.detail(id: post.id))
        }
    }

    private func applyFirstPage(_ response: FeedResponse, area: FeedArea, query: FeedQuery, viewingLocation: ViewingLocationDTO?) {
        if query != lastQuery { listReplacements += 1 }
        lastArea = area
        lastQuery = query
        loadedItems = response.posts
        seedPostDetails(response.posts)
        postsLoaded = true
        needsArea = response.requiresViewingLocation == true
        if needsArea { keepLookingForFix() } else { stopLookingForFix() }
        // With no area chosen the server names the place it fell back to; when the feed looked around the
        // device instead (location already allowed), say so rather than "Set an area".
        let aroundDevice = surface == .pulse && viewingLocation == nil && latitude == nil && area.latitude != nil
        onFallbackArea?(response.fallbackArea?.label ?? (aroundDevice ? "Near your location" : nil))
        applyPagination(response.pagination)
        scopeLabel = response.posts.first?.locationName ?? scopeLabel
        recomputeRadiusSuggestion()
        // Nothing was searched, so "no posts within 100 mi" would mislead.
        if needsArea { radiusSuggestion = nil }
        rebuildLoadedState()
    }

    /// The pill: the held page goes on screen (the list scrolls to its top).
    public func showNewPosts() {
        guard let pending = pendingFirstPage else { return }
        pendingFirstPage = nil
        newPostsCount = 0
        applyFirstPage(pending.response, area: pending.area, query: pending.query, viewingLocation: pending.viewingLocation)
    }

    /// Reopening Pulse: the stored first page for the stored area and the
    /// current filters, before anything is awaited (no skeleton).
    private func showStoredFirstPage() {
        guard let (area, viewingLocation) = storedArea() else { return }
        let query = makeQuery(area: area)
        guard let copy = store.peek(feedEndpoint(query), as: FeedResponse.self) else { return }
        if surface == .pulse {
            viewingRadiusMiles = area.radiusMiles ?? 100
            onAreaResolved?(viewingLocation)
        }
        listIsCurrent = copy.isFresh && !copy.refreshFailed
        applyFirstPage(copy.value, area: area, query: query, viewingLocation: viewingLocation)
    }

    /// `resolvedArea()` without waiting: only what is already known.
    private func storedArea() -> (FeedArea, ViewingLocationDTO?)? {
        if let latitude, let longitude {
            return (FeedArea(latitude: latitude, longitude: longitude), nil)
        }
        if surface == .pulse {
            guard readsAreaFromStore,
                  let stored = store.peek(ViewingLocationEndpoints.current(), as: ViewingLocationPayload.self)
            else { return nil }
            if let chosen = stored.value.viewingLocation {
                return (FeedArea(latitude: chosen.latitude, longitude: chosen.longitude, radiusMiles: chosen.radiusMiles), chosen)
            }
        }
        if let resolvedLatitude, let resolvedLongitude {
            return (FeedArea(latitude: resolvedLatitude, longitude: resolvedLongitude), nil)
        }
        guard let cached = locationProvider.cachedCoordinate() else { return nil }
        return (FeedArea(latitude: cached.latitude, longitude: cached.longitude), nil)
    }

    /// Keyset-paged follow-up fetch — appends below the loaded rows. Later
    /// pages continue the query the rows on screen came from (its area,
    /// filters and topic), never one chosen since: Sports tapped while its
    /// events load would otherwise add Sports posts under the old list.
    /// A page that adds no post to show (each one hidden here or already
    /// listed, or a short page while the server skips a long run of filtered
    /// posts) leaves no new last row to appear and ask for more, so the next
    /// page is read at once, up to `quietPageLimit` pages in a row.
    private func fetchNextPage() async {
        guard let query = lastQuery else { return }
        let generation = fetchGeneration
        isLoadingMore = true
        loadMoreError = nil
        defer { if generation == fetchGeneration { isLoadingMore = false } }
        var quietPages = 0
        while let cursorCreatedAt = nextCursorCreatedAt, let cursorId = nextCursorId {
            let shownBefore = loadedItems.filter(isVisible).count
            do {
                let response: FeedResponse = try await api.request(feedEndpoint(
                    query,
                    cursorCreatedAt: cursorCreatedAt,
                    cursorId: cursorId,
                    cursorRankBucket: nextCursorRankBucket
                ))
                guard generation == fetchGeneration else { return }
                // Seeded/system cards can repeat across pages — dedupe by id.
                let known = Set(loadedItems.map(\.id))
                loadedItems += response.posts.filter { !known.contains($0.id) }
                seedPostDetails(response.posts)
                applyPagination(response.pagination)
            } catch {
                guard generation == fetchGeneration else { return }
                // Keep the current rows and cursor until the user retries.
                hasMore = true
                loadMoreError = "Couldn't load more posts. Try again."
                rebuildLoadedState()
                return
            }
            if !hasMore || loadedItems.filter(isVisible).count > shownBefore { break }
            // A cursor that didn't move can't reach anything new.
            if nextCursorId == cursorId, nextCursorCreatedAt == cursorCreatedAt {
                hasMore = false
                break
            }
            quietPages += 1
            if quietPages == Self.quietPageLimit {
                loadMoreError = "Couldn't load more posts. Try again."
                break
            }
        }
        rebuildLoadedState()
    }

    /// `topic` param — Place-only, and only while a lane is active
    /// (`backend/routes/posts.js:1481-1484` rejects it elsewhere).
    private var topicQueryValue: String? {
        guard surface == .pulse, let activeTopic else { return nil }
        return activeTopic.queryValue
    }

    /// `eventKey` param — the user's pick, else the primary active event.
    private var resolvedEventKey: String? {
        eventKey ?? primarySportsEvent?.eventKey
    }

    private func applyPagination(_ pagination: FeedPagination?) {
        hasMore = pagination?.hasMore ?? false
        nextCursorId = pagination?.nextCursor
        nextCursorCreatedAt = pagination?.nextCursorCreatedAt
        nextCursorRankBucket = pagination?.nextCursorRankBucket
        if nextCursorId == nil || nextCursorCreatedAt == nil { hasMore = false }
    }

    /// Re-projects `loadedItems` (applying removals, mutes, optimistic
    /// overrides, and the search filter) into the render state. No-op while
    /// loading/error.
    private func rebuildLoadedState() {
        let visible = loadedItems.filter { isVisible($0) }
        if visible.isEmpty {
            if case .error = state { return }
            if needsArea {
                state = .empty(FeedSurface.noAreaContent)
            } else if surface == .pulse, let activeTopic, activeTopic != .sports {
                state = .empty(FeedSurface.quietTopicContent(activeTopic))
            } else {
                state = .empty(surface.emptyContent(scopeLabel: scopeLabel, followCount: 0, hasActiveFilter: activeIntent != .all))
            }
            return
        }
        var rows = visible.map { project($0) }
        let needle = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !needle.isEmpty {
            rows = rows.filter {
                $0.body.lowercased().contains(needle)
                    || ($0.title?.lowercased().contains(needle) ?? false)
                    || $0.authorName.lowercased().contains(needle)
            }
        }
        state = .loaded(rows)
    }

    private func isVisible(_ post: FeedPostDTO) -> Bool {
        if removedPostIds.contains(post.id) { return false }
        guard moderation.isVisible(
            postId: post.id,
            userId: post.userId,
            businessAuthorId: post.businessAuthorId,
            // As on the server, a topic mute never hides the viewer's own posts.
            topic: Self.isOwner(post: post, viewerId: viewerId) ? nil : post.topic
        ) else { return false }
        if moderation.isPostTypeMuted(post.postType, surface: surface.backendSurface) { return false }
        return true
    }

    /// Where the feed looks: the host's explicit coordinates, else (Nearby)
    /// the area chosen in the context bar, else the device location — the
    /// order web's `useFeedData` uses. Without the chosen area, Nearby sent
    /// no coordinates when location was off and stayed empty however many
    /// times an area was picked.
    private func resolvedArea() async throws -> (FeedArea, ViewingLocationDTO?) {
        if let latitude, let longitude {
            return (FeedArea(latitude: latitude, longitude: longitude), nil)
        }
        var fixIsTheOnlyArea = false
        if surface == .pulse {
            let read = try await areaRead()
            if let chosen = read.viewingLocation {
                return (FeedArea(latitude: chosen.latitude, longitude: chosen.longitude, radiusMiles: chosen.radiusMiles), chosen)
            }
            fixIsTheOnlyArea = !read.homes.contains { $0.latitude != nil && $0.longitude != nil }
        }
        // Where the device is now, on every first page: the tab keeps this model while its owner moves around. The
        // last fix stands in when there is no new one.
        var fix = locationProvider.cachedCoordinate()
        // Asking for location is "Use my location"'s job. Opening Pulse uses a fresh fix only when it needs no prompt.
        // While the server can fall back to the person's Home (or the last fix stands in) that wait is brief: a slow
        // GPS fix must not hold up the feed. With neither, the fix is the only area there is, so it keeps the usual window.
        if fix == nil, locationProvider.canLocateWithoutAsking {
            let onlyArea = fixIsTheOnlyArea && resolvedLatitude == nil
            fix = await locationProvider.requestCurrent(timeoutSeconds: onlyArea ? 4 : passiveLocationTimeoutSeconds)
        }
        if let fix { remember(fix) }
        guard let resolvedLatitude, let resolvedLongitude else { return (FeedArea(latitude: nil, longitude: nil), nil) }
        return (FeedArea(latitude: resolvedLatitude, longitude: resolvedLongitude), nil)
    }

    /// A move this far reads around the new point: about a twentieth of the
    /// 100 miles the server reads around a fix.
    private static let movedMeters: CLLocationDistance = 8000

    /// Bumped when another query's first page replaces the list (the device
    /// moved to a new area, or a filter changed): the list starts at its top,
    /// even when the reader was far down the old one.
    public private(set) var listReplacements = 0

    /// Keeps a new fix once it is `movedMeters` from the last one. Closer, it
    /// is the fix's own wobble, and a new point would read a new area, and
    /// drop the list, on every return.
    private func remember(_ fix: UserCoordinate) {
        if let resolvedLatitude, let resolvedLongitude {
            let last = CLLocation(latitude: resolvedLatitude, longitude: resolvedLongitude)
            let here = CLLocation(latitude: fix.latitude, longitude: fix.longitude)
            guard here.distance(from: last) >= Self.movedMeters else { return }
        }
        resolvedLatitude = fix.latitude
        resolvedLongitude = fix.longitude
    }

    /// With location allowed, "Set an area" isn't the last word: a first fix can take longer than a read waits (GPS
    /// alone, or indoors), and the prompt has nothing that reads again. Keeps looking, and reads again if the prompt is
    /// still up when the fix comes. Without permission this ends at once.
    private func keepLookingForFix() {
        guard lateFix == nil, locationProvider.canLocateWithoutAsking else { return }
        lateFix = Task { [weak self, locationProvider] in
            let fix = await locationProvider.requestCurrent(timeoutSeconds: Self.lateFixSeconds)
            guard let self, !Task.isCancelled else { return }
            lateFix = nil
            guard let fix else { return }
            resolvedLatitude = fix.latitude
            resolvedLongitude = fix.longitude
            if needsArea { await fetch() }
        }
    }

    private func stopLookingForFix() {
        lateFix?.cancel()
        lateFix = nil
    }

    // MARK: - Optimistic accessors

    private func effectiveIsSaved(_ post: FeedPostDTO) -> Bool {
        overrides[post.id]?.isSaved ?? post.userHasSaved
    }

    private func effectiveIsReposted(_ post: FeedPostDTO) -> Bool {
        overrides[post.id]?.isReposted ?? post.userHasReposted
    }

    private func effectiveShareCount(_ post: FeedPostDTO) -> Int {
        overrides[post.id]?.shareCount ?? post.shareCount
    }

    private func effectiveIsSolved(_ post: FeedPostDTO) -> Bool {
        overrides[post.id]?.isSolved ?? (post.state == "solved")
    }

    private func effectiveHasReacted(_ post: FeedPostDTO) -> Bool {
        overrides[post.id]?.hasReacted ?? post.userHasLiked
    }

    private func effectiveLikeCount(_ post: FeedPostDTO) -> Int {
        overrides[post.id]?.likeCount ?? post.likeCount
    }

    private func effectiveReactions(_ post: FeedPostDTO) -> PostReactions {
        overrides[post.id]?.reactions ?? post.emojiReactions
    }

    // MARK: - Projection

    private func project(_ post: FeedPostDTO) -> PulsePostCardContent {
        var live = PulseCardLiveValues(post)
        live.hasReacted = effectiveHasReacted(post)
        live.likeCount = effectiveLikeCount(post)
        live.reactions = effectiveReactions(post)
        live.isSaved = effectiveIsSaved(post)
        live.isReposted = effectiveIsReposted(post)
        live.shareCount = effectiveShareCount(post)
        live.isSolved = effectiveIsSolved(post)
        live.expiresAt = overrides[post.id]?.expiresAt ?? post.expiresAt
        live.keptOpen = post.keptOpenAt != nil || overrides[post.id]?.keptOpen == true
        live.commentCount = overrides[post.id]?.commentCount ?? post.commentCount
        live.pending = pendingActions[post.id] ?? []
        return Self.card(for: post, viewerId: viewerId, surface: surface, live: live)
    }

    /// The Pulse card for one row. `surface` is nil off the feed (a person's
    /// profile): no Beacon credential badge and no "Not helpful here".
    static func card( // swiftlint:disable:this function_body_length
        for post: FeedPostDTO,
        viewerId: String?,
        surface: FeedSurface?,
        live: PulseCardLiveValues
    ) -> PulsePostCardContent {
        let intent = PulseIntent.from(postType: post.postType)
        let initials = Self.initials(from: post.creator?.displayName ?? "?")
        let isBusiness = post.creator?.accountType == "business" || post.businessAuthorId != nil
        let likeCount = live.likeCount
        // An Event's Going (the backend's like counter), every other post's emoji.
        var reaction = PostReactionKind(postType: post.postType) == .going
            ? PulseReaction(kind: .going, likeCount: likeCount)
            : PulseReaction(emoji: live.reactions)
        if reaction.kind == .emoji { reaction.signals = PulseReinventedFlags.postSignals(post) }
        let hasReacted = reaction.kind == .going ? live.hasReacted : live.reactions.mine != nil
        let attendees: PulseAttendeeStrip? = intent == .event
            ? PulseAttendeeStrip(
                avatars: [],
                goingCount: likeCount, // backend doesn't surface attendees yet
                userIsGoing: hasReacted
            )
            : nil
        let isOwner = Self.isOwner(post: post, viewerId: viewerId)
        let isSolved = live.isSolved
        let expiresAt = live.expiresAt
        // Keep open and Close are the redesign's (Pulse S7, launch cut #11).
        let askIsOpen = LaunchFeatures.pulseRedesign && isOwner && !isSolved && PulsePostStatus.askIsOpen(
            postType: post.postType,
            state: post.state,
            resolution: post.resolution,
            expiresAt: expiresAt,
            createdAt: post.createdAt
        )
        let keptOpen = live.keptOpen
        let madeUp = post.penNameId.map { PulseMadeUpAuthor(penNameId: $0, isYou: post.viewerIsAuthor) }
        let authorName = post.creator?.displayName ?? "Pantopus user"
        var content = PulsePostCardContent(
            id: post.id,
            // The writer alone sees "Night Gardener (you)".
            authorName: madeUp?.isYou == true ? "\(authorName) (you)" : authorName,
            authorInitials: initials,
            // Beacon credentials come from the public profile, never the surface.
            // Other surfaces carry no verification field, so no badge (being
            // a business isn't being verified).
            authorVerified: surface == .beacons && post.creator?.credential?.status == "verified",
            avatarTint: isBusiness ? .violet : .sky,
            authorAvatarURL: post.creator?.profilePictureURL.flatMap(URL.init(string:)),
            meta: Self.metaString(post: post, intent: intent, madeUp: madeUp),
            intent: intent,
            title: post.title,
            body: post.content,
            event: PulseEventDetails(
                postType: post.postType,
                startsAt: post.eventDate,
                endsAt: post.eventEndDate,
                venue: post.eventVenue,
                isPlanPost: post.isPlanPost
            ),
            reaction: reaction,
            attendees: attendees,
            userHasReacted: hasReacted,
            // Image tiles render the full-size stills (thumbnails are
            // 200×200 and look soft at card width); thumbnails still ride
            // along because they're the only poster a video tile has.
            media: PostMediaItem.items(
                urls: post.mediaURLs,
                types: post.mediaTypes,
                thumbnails: post.mediaThumbnails,
                liveURLs: post.mediaLiveURLs
            ),
            commentCount: live.commentCount,
            actions: PulsePostActions(
                isSeeded: post.isSeeded,
                isSaved: live.isSaved,
                isReposted: live.isReposted,
                shareCount: live.shareCount,
                isSolved: isSolved,
                isOwner: isOwner,
                canMarkSolved: isOwner && post.postType == "ask_local" && !isSolved,
                canFlagNotHelpful: (surface?.supportsNotHelpful ?? false) && !isOwner && !post.isSeeded,
                muteEntityType: post.businessAuthorId != nil ? .business : (post.userId != nil ? .user : nil),
                muteEntityId: post.businessAuthorId ?? post.userId,
                muteEntityName: post.creator?.displayName ?? "this author",
                // A type this build doesn't know has no chip to name, so no type mute.
                postType: intent == .generic ? nil : post.postType,
                topicLabel: intent.cardChipLabel,
                pending: live.pending,
                canCloseAsk: askIsOpen,
                canKeepAskOpen: askIsOpen && !keptOpen,
                isPlanPost: post.isPlanPost
            ),
            chipLabel: intent.chipLabel(lostFoundType: post.lostFoundType),
            isVisitor: post.isVisitorPost && post.locationBasis != "photo",
            origin: post.origin,
            // Topics on cards are the redesign's (Pulse S4, launch cut #11).
            pulseTopic: LaunchFeatures.pulseRedesign ? PulseTopic(stored: post.topic) : nil,
            status: Self.status(of: post, solved: isSolved, going: likeCount, expiresAt: expiresAt),
            // The viewer's repost or undo here changes the line at once, before the next read.
            repostedBy: Self.repostedByText(FeedRepostedBy.live(
                post.repostedBy,
                serverReposted: post.userHasReposted,
                reposted: live.isReposted
            )),
            authorLink: Self.authorLink(for: post),
            source: post.source,
            quoted: PulseQuotedPost(post.quotedPost)
        )
        // A story Today's Around you posted for an outlet, and who replied to it (PulseStory.swift).
        content.story = PulseStory(aroundYou: post.aroundYou, source: post.source, text: post.content)
        content.conversation = live.commentCount > 0 ? PulseConversation(post.conversation) : nil
        content.madeUp = madeUp
        content.postKind = ReinventedPostKind(post)
        if isSolved { content.postKind.isSolved = true } // "Mark solved" tapped here, before the next read
        return content
    }

    /// Where the author's photo and name lead, as on the post's page: a business's published page or a person's
    /// profile. A tip, a creator persona (whose id is not the person's) and a post written as a home lead nowhere.
    static func authorLink(for post: FeedPostDTO) -> PulseAuthorLink? {
        // A made-up name leads to its small card (the card opens it), never to a profile.
        guard !post.isSeeded, post.penNameId == nil, let creator = post.creator else { return nil }
        switch creator.identityType {
        case "business":
            return creator.businessPageId.map { .business($0) }
        case "persona", "home":
            return nil
        default:
            guard post.businessAuthorId == nil, let userId = post.userId, !userId.isEmpty else { return nil }
            return .person(userId: userId)
        }
    }

    /// "You reposted", "You and Ben C. reposted", "You and 2 others reposted" (contract §1, as on web).
    private static func repostedByText(_ repostedBy: FeedRepostedBy?) -> String? {
        guard let repostedBy, let first = repostedBy.names.first, repostedBy.count >= 1 else { return nil }
        if repostedBy.count == 1 { return "\(first) reposted" }
        if repostedBy.count == 2, repostedBy.names.count >= 2 { return "\(first) and \(repostedBy.names[1]) reposted" }
        let others = repostedBy.count - 1
        return "\(first) and \(others) \(others == 1 ? "other" : "others") reposted"
    }

    /// How the post ended, or when a Heads-up ends (Pulse S7); none while the
    /// Pulse redesign is off (launch cut #11), when the card shows October 13's
    /// Solved badge instead.
    private static func status(of post: FeedPostDTO, solved: Bool, going: Int, expiresAt: String?) -> PulsePostStatus? {
        guard LaunchFeatures.pulseRedesign else { return nil }
        return PulsePostStatus.from(
            resolution: post.resolution,
            // "Mark solved" tapped here reads as answered before the next read.
            state: solved ? "solved" : post.state,
            postType: post.postType,
            goingCount: going,
            expiresAt: expiresAt
        )
    }

    private static func isOwner(post: FeedPostDTO, viewerId: String?) -> Bool {
        guard let viewerId, !viewerId.isEmpty else { return false }
        if post.userId == viewerId { return true }
        return post.creator?.id == viewerId
    }

    private static func metaString(post: FeedPostDTO, intent _: PulseIntent, madeUp: PulseMadeUpAuthor? = nil) -> String {
        var parts = [relative(timestamp: post.createdAt)]
        // A made-up name: "Verified home nearby" for others (never a distance), "Only you can see this is you" for
        // its writer.
        if let madeUp {
            parts.insert(madeUp.isYou ? "Only you can see this is you" : "Verified home nearby", at: 0)
        }
        // Ahead of the place so a long place name never truncates it; web draws the badge beside the time.
        // A post the author's own photo placed says so instead of Visitor.
        if let photo = post.photoProvenanceLabel() {
            parts.append(photo)
        } else if post.isVisitorPost {
            parts.append("Visitor")
        }
        // The topic too (Pulse S4): "Mute this topic" names what the card shows.
        if LaunchFeatures.pulseRedesign, let topic = PulseTopic(stored: post.topic) { parts.append(topic.label) }
        if let locality = post.locationName, !locality.isEmpty { parts.append(locality) }
        return parts.joined(separator: " · ")
    }

    nonisolated static func relative(timestamp: String) -> String {
        PulseTimestampFormatters.relative(timestamp: timestamp)
    }

    nonisolated static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}

/// Thread-safe cached date formatters for feed card timestamps (avoids per-row formatter allocations on scroll/rebuild).
private enum PulseTimestampFormatters {
    private static let lock = NSLock()
    private static let fractionalISO: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plainISO = ISO8601DateFormatter()
    private static let relativeFormatter: RelativeDateTimeFormatter = {
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .short
        return f
    }()

    static func relative(timestamp: String) -> String {
        lock.lock()
        defer { lock.unlock() }
        let now = Date()
        let date = fractionalISO.date(from: timestamp) ?? plainISO.date(from: timestamp) ?? now
        // A fresh post can be a hair ahead of the phone's clock; "in 0 sec." reads as a bug.
        if now.timeIntervalSince(date) < 60 { return "Just now" }
        return relativeFormatter.localizedString(for: date, relativeTo: now)
    }
}

/// Where a feed request looks: coordinates plus the viewing radius, when known.
private struct FeedArea: Equatable {
    let latitude: Double?
    let longitude: Double?
    var radiusMiles: Double?
}

/// Query fields that must match before a failed refresh may retain its rows.
private struct FeedQuery: Equatable {
    let surface: String
    let area: FeedArea
    let postType: String?
    let topic: String?
    let sportsMode: String?
    let eventKey: String?
}

// MARK: - Pin to profile

extension PulseFeedViewModel {
    /// "Pin to profile" / "Unpin from profile" on your own posts (PRF SRV-3;
    /// the server marks only those); nil hides it.
    func profilePinTitle(postId: String) -> String? {
        guard let post = loadedItems.first(where: { $0.id == postId }) else { return nil }
        return ProfilePins.shared.menuTitle(
            postId,
            server: post.profilePinned,
            canShowOnProfile: post.showOnProfile != false && post.businessAuthorId == nil
        )
    }

    func toggleProfilePin(postId: String) async {
        guard let post = loadedItems.first(where: { $0.id == postId }) else { return }
        toastMessage = await ProfilePins.shared.toggle(postId, server: post.profilePinned, client: api).text
    }
}
