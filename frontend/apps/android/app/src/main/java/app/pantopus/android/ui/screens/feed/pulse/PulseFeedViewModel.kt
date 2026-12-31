@file:Suppress(
    "MagicNumber",
    "PackageNaming",
    "TooManyFunctions",
    "LargeClass",
    "LongMethod",
    "LongParameterList",
)

package app.pantopus.android.ui.screens.feed.pulse

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.identity.ProfileChanges
import app.pantopus.android.data.api.models.feed.FeedMuteEntityType
import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.feed.FeedRepostedBy
import app.pantopus.android.data.api.models.feed.FeedResponse
import app.pantopus.android.data.api.models.location.ViewingLocationDto
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.api.models.posts.PostReactionKind
import app.pantopus.android.data.api.models.posts.PostReactionSummary
import app.pantopus.android.data.api.models.sports.ActiveSportsEventDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.feed.FeedActionsRepository
import app.pantopus.android.data.feed.FeedModerationStore
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.PASSIVE_LOCATION_TIMEOUT_MILLIS
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.data.posts.FeedQuery
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.PulseRepository
import app.pantopus.android.data.sports.SportsRepository
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.ui.screens.feed.FeedEmptyContent
import app.pantopus.android.ui.screens.feed.FeedRadiusSuggestion
import app.pantopus.android.ui.screens.feed.FeedSurface
import app.pantopus.android.ui.screens.profile.ProfilePinCopy
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Where a feed request looks: coordinates plus the viewing radius, when known. */
private const val MAX_HELD_POSTS = 100

/** How long "Set an area" keeps looking for a slow first fix, in the background, once a read has given up on it. */
private const val LATE_FIX_TIMEOUT_MILLIS = 30_000L

private data class FeedArea(
    val latitude: Double?,
    val longitude: Double?,
    val radiusMiles: Double? = null,
    val viewingLocation: ViewingLocationDto? = null,
)

/** Render state for the Pulse feed screen. */
sealed interface PulseFeedUiState {
    data object Loading : PulseFeedUiState

    data class Empty(
        val content: FeedEmptyContent,
        /** No area was searched: the call to action opens the area switcher instead of the composer. */
        val needsArea: Boolean = false,
        /** A topic with nothing in it: the call to action shows all topics again (Pulse build S4). */
        val clearsTopic: Boolean = false,
    ) : PulseFeedUiState

    data class Loaded(
        val rows: List<PulsePostCardContent>,
    ) : PulseFeedUiState

    data class Error(
        val message: String,
    ) : PulseFeedUiState
}

/**
 * Per-post client-side overrides applied on top of the last server page.
 * Keeps optimistic save / repost / solve state without re-fetching.
 */
private data class PulsePostOverride(
    val isSaved: Boolean? = null,
    val isReposted: Boolean? = null,
    val shareCount: Int? = null,
    val isSolved: Boolean? = null,
    val hasReacted: Boolean? = null,
    val likeCount: Int? = null,
    /** An emoji post's counts and the viewer's emoji after their pick. */
    val reactions: PostReactionSummary? = null,
    /** The "reposted" line after the viewer's repost or undo here (contract §1); null keeps the row's own. */
    val repostLine: RepostLine? = null,
)

/** A "reposted" line set here; its [value] may be null (the viewer's undo left no names). */
private data class RepostLine(
    val value: FeedRepostedBy?,
)

/** Pulse feed view-model. */
@HiltViewModel
class PulseFeedViewModel
    @Inject
    constructor(
        private val repo: PostsRepository,
        private val feedActions: FeedActionsRepository,
        private val authRepo: AuthRepository,
        private val locationProvider: LocationProvider,
        private val postsRefresh: PulsePostsRefreshNotifier,
        /** `GET /api/sports/active-events` — backs the Sports lane. */
        private val sportsRepo: SportsRepository,
        /**
         * App-wide mute / hide layer shared by every feed surface, mirroring
         * RN's `PantopusProvider` (`mutedEntities` + `hiddenPostIds`).
         */
        private val moderation: FeedModerationStore,
        /** `GET /api/location` — the area chosen in the Nearby context bar. */
        private val viewingLocation: ViewingLocationRepository,
        /** Pulse's own routes: the asker's keep-open and close (S7). */
        private val pulseRepo: PulseRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<PulseFeedUiState>(PulseFeedUiState.Loading)
        val state: StateFlow<PulseFeedUiState> = _state.asStateFlow()

        private val _fallbackAreaLabel = MutableStateFlow<String?>(null)

        /** Where the server looked when no area was given ("Near Camas, WA"), or null. */
        val fallbackAreaLabel: StateFlow<String?> = _fallbackAreaLabel.asStateFlow()

        private val _activeIntent = MutableStateFlow(PulseIntent.All)
        val activeIntent: StateFlow<PulseIntent> = _activeIntent.asStateFlow()

        // Topic lane (Nearby only).

        /**
         * Active topic lane. Non-null swaps the post-type chip row for the
         * topic's own mode chips — RN `useFeedFiltering.ts:45-50`.
         */
        private val _activeTopic = MutableStateFlow<PulseTopic?>(null)
        val activeTopic: StateFlow<PulseTopic?> = _activeTopic.asStateFlow()

        /** Mode chip inside the Sports lane. */
        private val _sportsMode = MutableStateFlow(PulseSportsMode.ForYou)
        val sportsMode: StateFlow<PulseSportsMode> = _sportsMode.asStateFlow()

        /**
         * Event the `event` mode chip is scoped to. Defaults to the
         * primary active event when the user hasn't picked one.
         */
        private var eventKey: String? = null

        /** Currently-active major sports events, highest priority first. */
        private val _activeSportsEvents = MutableStateFlow<List<ActiveSportsEventDto>>(emptyList())
        val activeSportsEvents: StateFlow<List<ActiveSportsEventDto>> = _activeSportsEvents.asStateFlow()

        /**
         * Highest-priority active event — labels the `event` chip and backs
         * the active-event module.
         */
        private val _primarySportsEvent = MutableStateFlow<ActiveSportsEventDto?>(null)
        val primarySportsEvent: StateFlow<ActiveSportsEventDto?> = _primarySportsEvent.asStateFlow()

        /** Topics offered on this surface. Topic lanes are Nearby-only; the October 13 lane (the Pulse redesign off) had Sports alone. */
        val availableTopics: List<PulseTopic>
            get() =
                when {
                    _surface.value != FeedSurface.Pulse -> emptyList()
                    LaunchFeatures.pulseRedesign -> PulseTopic.entries.toList()
                    else -> listOf(PulseTopic.Sports)
                }

        /** True while the Sports lane is showing. */
        val isInSportsLane: Boolean
            get() = _surface.value == FeedSurface.Pulse && _activeTopic.value == PulseTopic.Sports

        /**
         * Mode chips for the active lane — the `event` chip is relabelled
         * with the primary event's short label and hidden when nothing is
         * live (RN `FeedScreen.tsx:117-127`).
         */
        fun sportsModeChips(): List<Pair<PulseSportsMode, String>> {
            if (!isInSportsLane) return emptyList()
            val primaryLabel = _primarySportsEvent.value?.chipLabel
            return PulseSportsMode.entries.mapNotNull { mode ->
                when {
                    mode != PulseSportsMode.Event -> mode to mode.label
                    primaryLabel != null -> mode to primaryLabel
                    else -> null
                }
            }
        }

        // Radius suggestion.

        private val _viewingRadiusMiles = MutableStateFlow(100.0)

        /**
         * Radius of the viewer's active viewing location. Set by the
         * context bar so the suggestion ladder lines up with the server.
         */
        val viewingRadiusMiles: StateFlow<Double> = _viewingRadiusMiles.asStateFlow()

        private val _radiusSuggestion = MutableStateFlow<FeedRadiusSuggestion?>(null)

        /**
         * Proposed radius change when the lane came back nearly empty (or
         * overwhelmingly full). `null` hides the banner.
         */
        val radiusSuggestion: StateFlow<FeedRadiusSuggestion?> = _radiusSuggestion.asStateFlow()

        /**
         * Session-scoped dismissal, re-armed whenever the radius changes —
         * RN `useRadiusSuggestion.ts:117-122`.
         */
        private var radiusSuggestionDismissed = false

        /**
         * True once the current query's posts have loaded. The banner counts
         * real posts, never the empty list of a load that is still running
         * or failed.
         */
        private var postsLoaded = false

        /** True while a pull-to-refresh refetch is in flight (drives the spinner). */
        private val _isRefreshing = MutableStateFlow(false)
        val isRefreshing: StateFlow<Boolean> = _isRefreshing.asStateFlow()

        /** True while a next-page fetch is in flight (drives the list footer). */
        private val _isLoadingMore = MutableStateFlow(false)
        val isLoadingMore: StateFlow<Boolean> = _isLoadingMore.asStateFlow()
        private val _loadMoreError = MutableStateFlow<String?>(null)
        val loadMoreError: StateFlow<String?> = _loadMoreError.asStateFlow()

        /** Client-side search over the loaded pages. */
        private val _searchText = MutableStateFlow("")
        val searchText: StateFlow<String> = _searchText.asStateFlow()

        /** Which surface this feed renders (Nearby / Connections / Beacons). */
        private val _surface = MutableStateFlow(FeedSurface.Pulse)
        val surface: StateFlow<FeedSurface> = _surface.asStateFlow()
        private var surfaceConfigured = false

        /**
         * True when the Nearby / Connections toggle row should render. The
         * Beacon Updates route locks its surface, matching RN's
         * `hideSurfaceTabs`.
         */
        private val _showsSurfaceToggle = MutableStateFlow(true)
        val showsSurfaceToggle: StateFlow<Boolean> = _showsSurfaceToggle.asStateFlow()

        /** Transient banner text — mirrors RN's `showToast` calls. */
        private val _toastMessage = MutableStateFlow<String?>(null)
        val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

        /** The toast's button ("View" after a save, "Undo" after a hide), shown while the toast says its words. */
        private val _toastAction = MutableStateFlow<PulseToastActionFor?>(null)
        val toastAction: StateFlow<PulseToastActionFor?> = _toastAction.asStateFlow()
        private var toastSerial = 0L

        /** The post whose overflow sheet is open, if any. */
        private val _overflowPostId = MutableStateFlow<String?>(null)
        val overflowPostId: StateFlow<String?> = _overflowPostId.asStateFlow()

        /** The post whose Repost chooser is open (contract §2), if any. */
        private val _repostChooserPostId = MutableStateFlow<String?>(null)
        val repostChooserPostId: StateFlow<String?> = _repostChooserPostId.asStateFlow()

        /** The post awaiting a report-reason pick, if any. */
        private val _reportingPostId = MutableStateFlow<String?>(null)
        val reportingPostId: StateFlow<String?> = _reportingPostId.asStateFlow()

        /** The post awaiting delete confirmation, if any. */
        private val _deletingPostId = MutableStateFlow<String?>(null)
        val deletingPostId: StateFlow<String?> = _deletingPostId.asStateFlow()

        /** The Ask whose "Close" waits for its confirmation (S7). */
        private val _closingAskId = MutableStateFlow<String?>(null)
        val closingAskId: StateFlow<String?> = _closingAskId.asStateFlow()

        /** Asks kept open here (or refused as already kept open): "Keep open 7 more days" no longer shows. */
        private var keptOpenIds: Set<String> = emptySet()
        private val endingAskIds = mutableSetOf<String>()

        /**
         * Posts that ended while this list showed them (an Ask closed here or on its page, a post deleted, archived or
         * found gone elsewhere), with the read generation then: hidden until restored or a newer read returns them open.
         */
        private val endedPostGenerations = mutableMapOf<String, Int>()

        /** The last ended-or-restored change from other screens this list has applied. */
        private var postEventsSeen = 0L

        /** The post whose author is awaiting mute confirmation, if any. */
        private val _mutingPostId = MutableStateFlow<String?>(null)
        val mutingPostId: StateFlow<String?> = _mutingPostId.asStateFlow()

        /** True while the Pulse preferences sheet is presented. */
        private val _showsPreferences = MutableStateFlow(false)
        val showsPreferences: StateFlow<Boolean> = _showsPreferences.asStateFlow()

        private var scopeLabel: String? = null
        private var latitude: Double? = null
        private var longitude: Double? = null
        private var resolvedLatitude: Double? = null
        private var resolvedLongitude: Double? = null
        private var lateFix: Job? = null

        /** The last chosen-area read listed a Home, which Pulse falls back to when the feed sends no coordinates. */
        private var homeFallback = false

        /** The area the last first-page fetch used; later pages reuse it. */
        private var lastArea: FeedArea? = null

        /** The query of the first page on screen; later pages continue it. */
        private var lastQuery: FeedQuery? = null
        private var loading = false

        /**
         * Bumped per fetch; only the latest fetch's response is applied, so a
         * filter tapped while a load is in flight still takes effect.
         */
        private var fetchGeneration = 0

        /** All pages loaded so far — search filters project from this. */
        private var loadedPosts: List<FeedPost> = emptyList()
        private var heldPosts: List<FeedPost> = emptyList()

        /**
         * A first page that doesn't reach the rows on screen (more posts came in than a page holds), waiting while the
         * reader is below the top: it replaces those rows when they go back up, so the posts in between load in order.
         */
        private var heldFirstPage: FeedResponse? = null
        private var readingAtTop = true
        private val _newPostCount = MutableStateFlow(0)
        val newPostCount: StateFlow<Int> = _newPostCount.asStateFlow()

        /** New head rows wait while the reader is below the top, just as on web. */
        fun readingPosition(atTop: Boolean) {
            readingAtTop = atTop
            if (atTop) showNewPosts()
        }

        fun showNewPosts() {
            heldFirstPage?.let { page ->
                replaceList(page.posts)
                applyPagination(page.pagination)
                rebuildLoadedState()
                return
            }
            if (heldPosts.isEmpty()) return
            loadedPosts = (heldPosts + loadedPosts).distinctBy { it.id }
            heldPosts = emptyList()
            _newPostCount.value = 0
            rebuildLoadedState()
        }

        private var nextCursorCreatedAt: String? = null
        private var nextCursorId: String? = null
        private var nextCursorRankBucket: Int? = null
        private var hasMore = false

        /** The page read in flight; bumped when the list is replaced, so a page of the old list is dropped when it lands. */
        private var pageReads = 0

        /** Optimistic per-post state layered over [loadedPosts]. */
        private var overrides: Map<String, PulsePostOverride> = emptyMap()
        private val liking = mutableSetOf<String>()
        private val saving = mutableSetOf<String>()
        private val reposting = mutableSetOf<String>()
        private val pinning = mutableSetOf<String>()
        private val hiding = mutableSetOf<String>()
        private val markingNotHelpful = mutableSetOf<String>()
        private val solving = mutableSetOf<String>()
        private val dismissingFacts = mutableSetOf<String>()
        private val mutingAuthors = mutableSetOf<String>()
        private val mutingTypes = mutableSetOf<String>()
        private val mutingTopics = mutableSetOf<String>()
        private val reporting = mutableSetOf<String>()
        private val deleting = mutableSetOf<String>()
        private var actionRevision = 0

        /**
         * Posts removed client-side by *this* surface (deleted / dismissed).
         * Hides live in [moderation] instead — they are app-wide.
         */
        private var removedPostIds: Set<String> = emptySet()

        /**
         * Pulse topics muted from a card here, hidden at once; the server leaves them out of every later read. A topic
         * unmuted from the preferences sheet leaves this set ([topicUnmuted]).
         */
        private var mutedTopicKeys: Set<String> = emptySet()

        /** Signed-in user id — gates delete / mark-solved / report per RN. */
        private val viewerId: String?
            get() = (authRepo.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** The screen collects own-post events only while visible; hidden feeds wait for their next entry. */
        val postChanges = postsRefresh.ticks

        /** Wire location coordinates from the host before the first load. */
        fun configureLocation(
            latitude: Double?,
            longitude: Double?,
        ) {
            this.latitude = latitude
            this.longitude = longitude
        }

        /** Select the surface (Pulse vs Connections vs Beacons) before the first load. */
        fun configureSurface(surface: FeedSurface) {
            // The screen enters composition again after a post, composer, or tab visit. Its route default must
            // not replace the person's selected surface while the retained VM still holds that surface's rows.
            if (surfaceConfigured) return
            surfaceConfigured = true
            _surface.value = surface
            _showsSurfaceToggle.value = surface in FeedSurface.toggleSurfaces
        }

        /**
         * Entry and every return (Instant Screens). A first entry shows the stored first page for the stored area and
         * the current filters at once; coming back (from a post) reads again only once the store says the page is out
         * of date (Nearby: 2 minutes, or an own post).
         */
        fun load() {
            applyPostEventsFromElsewhere()
            if (_state.value is PulseFeedUiState.Loaded) {
                val query = lastQuery
                if (query == null || !repo.feedFirstPageIsCurrent(query)) fetch(quiet = true)
                return
            }
            fetch()
        }

        fun refresh() = fetch(isRefresh = true)

        /**
         * The Nearby posts are on screen: the person's "since you last looked" marker moves to now, at most every
         * 5 minutes (AI assistant phase 2 contract §6.1), so the assistant's catch-up starts from here.
         */
        fun markNearbySeen() {
            if (_surface.value != FeedSurface.Pulse) return
            val userId = viewerId ?: return
            viewModelScope.launch { repo.markNearbySeen(userId) }
        }

        /** Keep the context bar aligned with the accepted feed request's area. */
        var onViewingAreaResolved: (ViewingLocationDto) -> Unit = {}

        /**
         * Nearby ↔ Connections toggle. Clears the chip filter like RN's
         * `handleSurfaceChange` (`useFeedData.ts:228-233`).
         */
        fun selectSurface(next: FeedSurface) {
            if (_surface.value == next) return
            _surface.value = next
            _showsSurfaceToggle.value = next in FeedSurface.toggleSurfaces
            _activeIntent.value = PulseIntent.All
            // Leaving Nearby clears the topic lane — topics are
            // Nearby-only (RN `useFeedFiltering.ts:24-27`).
            if (next != FeedSurface.Pulse) _activeTopic.value = null
            loadedPosts = emptyList()
            postsLoaded = false
            overrides = emptyMap()
            removedPostIds = emptySet()
            _state.value = PulseFeedUiState.Loading
            fetch()
        }

        fun selectIntent(intent: PulseIntent) {
            if (_activeIntent.value == intent) return
            _activeIntent.value = intent
            fetch()
        }

        /**
         * Topic-chip tap. Passing `null` (or re-tapping the active chip)
         * exits the lane. Entering or leaving resets the post-type filter
         * and the sports mode — RN `useFeedFiltering.ts:29-42`.
         */
        fun selectTopic(topic: PulseTopic?) {
            if (_activeTopic.value == topic) return
            _activeTopic.value = topic
            _activeIntent.value = PulseIntent.All
            _sportsMode.value = PulseSportsMode.ForYou
            eventKey = null
            if (topic == PulseTopic.Sports && _activeSportsEvents.value.isEmpty()) {
                loadActiveSportsEvents { fetch() }
            } else {
                fetch()
            }
        }

        /** Sports mode-chip tap. */
        fun selectSportsMode(mode: PulseSportsMode) {
            if (_sportsMode.value == mode) return
            _sportsMode.value = mode
            fetch()
        }

        /**
         * "See threads" on the active-event module — pins the lane to that
         * event and switches to the `event` mode.
         */
        fun selectSportsEvent(key: String) {
            eventKey = key
            _sportsMode.value = PulseSportsMode.Event
            fetch()
        }

        /**
         * Read `GET /api/sports/active-events`. Optional: a failure just
         * hides the event chip and the module.
         */
        fun loadActiveSportsEvents(then: () -> Unit = {}) {
            viewModelScope.launch {
                val data = (sportsRepo.activeEvents() as? NetworkResult.Success)?.data
                _activeSportsEvents.value = data?.events.orEmpty()
                _primarySportsEvent.value = data?.primaryEvent ?: data?.events?.firstOrNull()
                then()
            }
        }

        /**
         * Sync the viewing radius from the context bar. A manual change
         * re-arms the suggestion banner.
         */
        fun setViewingRadiusMiles(miles: Double) {
            if (_viewingRadiusMiles.value == miles) return
            _viewingRadiusMiles.value = miles
            radiusSuggestionDismissed = false
            recomputeRadiusSuggestion()
        }

        /** Dismiss the radius-suggestion banner for this radius. */
        fun dismissRadiusSuggestion() {
            radiusSuggestionDismissed = true
            _radiusSuggestion.value = null
        }

        private fun recomputeRadiusSuggestion() {
            if (_surface.value != FeedSurface.Pulse || radiusSuggestionDismissed || !postsLoaded) {
                _radiusSuggestion.value = null
                return
            }
            _radiusSuggestion.value =
                FeedRadiusSuggestion.compute(
                    currentRadius = _viewingRadiusMiles.value,
                    itemCount = loadedPosts.size,
                )
        }

        /**
         * `topic` param — Place-only, and only while a lane is active
         * (`backend/routes/posts.js:1481-1484` rejects it elsewhere).
         */
        private fun topicQueryValue(): String? = if (_surface.value == FeedSurface.Pulse) _activeTopic.value?.key else null

        /** `eventKey` param — the user's pick, else the primary event. */
        private fun resolvedEventKey(): String? = eventKey ?: _primarySportsEvent.value?.eventKey

        /** Update the search query — filters the loaded pages client-side. */
        fun setSearchText(text: String) {
            _searchText.value = text
            rebuildLoadedState()
        }

        fun dismissToast() {
            _toastMessage.value = null
            _toastAction.value = null
        }

        /** A toast with a button; the next toast (which sets only its words) leaves the button behind. */
        private fun showToast(
            message: String,
            action: PulseToastAction,
        ) {
            _toastAction.value = PulseToastActionFor(message, action, ++toastSerial)
            _toastMessage.value = message
        }

        fun openOverflow(postId: String) {
            _overflowPostId.value = postId
        }

        fun dismissOverflow() {
            _overflowPostId.value = null
        }

        /** ↻ on a card, or Repost in its menu: the chooser opens instead of reposting at once (contract §2). */
        fun openRepostChooser(postId: String) {
            _overflowPostId.value = null
            _repostChooserPostId.value = postId
        }

        fun dismissRepostChooser() {
            _repostChooserPostId.value = null
        }

        /**
         * "Repost with your words": the chooser closes and the post's card is copied for the composer's quoted card
         * (the composer reads it fresh too). The screen then opens the composer.
         */
        fun prepareQuote(postId: String) {
            _repostChooserPostId.value = null
            seedPostForOpen(postId)
        }

        fun beginReport(postId: String) {
            _overflowPostId.value = null
            _reportingPostId.value = postId
        }

        fun cancelReport() {
            _reportingPostId.value = null
        }

        fun beginDelete(postId: String) {
            _overflowPostId.value = null
            _deletingPostId.value = postId
        }

        fun cancelDelete() {
            _deletingPostId.value = null
        }

        /**
         * "Keep open 7 more days" on the asker's own open Ask (S7, contract 2.12): once per Ask. A refusal shows the
         * server's sentence; "already kept open" also hides the entry.
         */
        fun keepOpen(postId: String) {
            if (!endingAskIds.add(postId)) return
            _overflowPostId.value = null
            viewModelScope.launch {
                try {
                    when (val result = pulseRepo.keepOpen(postId)) {
                        is NetworkResult.Success -> {
                            keptOpenIds = keptOpenIds + postId
                            _toastMessage.value = "Kept open for 7 more days."
                            rebuildLoadedState()
                        }
                        is NetworkResult.Failure -> {
                            if (PulseRepository.refusalCode(result.error) == PulseRepository.ALREADY_KEPT_OPEN) {
                                keptOpenIds = keptOpenIds + postId
                                rebuildLoadedState()
                            }
                            _toastMessage.value = result.error.displayMessage("Couldn't keep it open. Try again.")
                            refresh()
                        }
                    }
                } finally {
                    endingAskIds.remove(postId)
                    rebuildLoadedState()
                }
            }
        }

        /** "Close" on the asker's own open Ask asks first (S7). */
        fun beginCloseAsk(postId: String) {
            _overflowPostId.value = null
            _closingAskId.value = postId
        }

        fun cancelCloseAsk() {
            _closingAskId.value = null
        }

        /** The confirmed "Close": the Ask ends (`closed` or `closed_unanswered`) and leaves the list (contract 2.12). */
        fun closeAsk(postId: String) {
            if (!endingAskIds.add(postId)) return
            _closingAskId.value = null
            viewModelScope.launch {
                try {
                    when (val result = pulseRepo.close(postId)) {
                        is NetworkResult.Success -> {
                            endedPostGenerations[postId] = fetchGeneration
                            // Other lists (My posts, another feed) hide it too.
                            postsRefresh.notifyPostEnded(postId)
                            _toastMessage.value = "Question closed."
                            rebuildLoadedState()
                        }
                        is NetworkResult.Failure -> {
                            _toastMessage.value = result.error.displayMessage("Couldn't close it. Try again.")
                            refresh()
                        }
                    }
                } finally {
                    endingAskIds.remove(postId)
                    rebuildLoadedState()
                }
            }
        }

        fun beginMuteAuthor(postId: String) {
            _overflowPostId.value = null
            _mutingPostId.value = postId
        }

        fun cancelMuteAuthor() {
            _mutingPostId.value = null
        }

        fun openPreferences() {
            _showsPreferences.value = true
        }

        fun dismissPreferences() {
            _showsPreferences.value = false
        }

        /**
         * Keyset pagination — fires when the last loaded row appears.
         * No-ops while a fetch is in flight or when the feed is exhausted.
         */
        fun loadMoreIfNeeded(rowId: String) {
            val canFetchMore = hasMore && !_isLoadingMore.value && !loading
            if (!canFetchMore || _loadMoreError.value != null) return
            val lastId = visiblePosts().lastOrNull()?.id ?: return
            if (rowId != lastId) return
            fetchNextPage()
        }

        fun retryLoadMore() {
            if (!hasMore || _isLoadingMore.value || loading) return
            fetchNextPage()
        }

        /**
         * An emoji picked on a post's card: it becomes the viewer's reaction, or takes theirs away when it already is.
         * Shown at once (counts, total, selection), then `POST /api/posts/:id/like` `{"reaction": …}` and the server's
         * counts; rolled back on failure. A pick while one is pending does nothing. An Event takes Going ([tapReaction]).
         */
        fun chooseReaction(
            postId: String,
            emoji: PostReactionEmoji,
        ) {
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (PostReactionKind.fromPostType(post.postType) != PostReactionKind.Emoji || !liking.add(postId)) return
            actionRevision++
            val original = effectiveReactions(post)
            val originalHasReacted = effectiveHasReacted(post)
            val originalCount = effectiveLikeCount(post)
            val next = original.afterPicking(emoji)
            val optimistic = original.withMine(next)
            putOverride(postId) { it.copy(reactions = optimistic, hasReacted = next != null, likeCount = optimistic.total) }
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (val result = repo.setReaction(postId, next)) {
                        is NetworkResult.Success ->
                            putOverride(postId) {
                                it.copy(
                                    reactions = optimistic.settled(result.data),
                                    hasReacted = result.data.liked,
                                    likeCount = result.data.likeCount,
                                )
                            }
                        is NetworkResult.Failure -> {
                            putOverride(postId) {
                                it.copy(reactions = original, hasReacted = originalHasReacted, likeCount = originalCount)
                            }
                            _toastMessage.value = "Couldn't update your reaction. Try again."
                        }
                    }
                } finally {
                    liking.remove(postId)
                    actionRevision++
                    rebuildLoadedState()
                }
            }
        }

        /**
         * Tap on an Event's Going. Optimistically toggles the per-post `userHasReacted` + going count, then hits
         * `POST /api/posts/:id/like` `{"liked": …}`. Rolls back on failure.
         */
        fun tapReaction(postId: String) {
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (PostReactionKind.fromPostType(post.postType) != PostReactionKind.Going || !liking.add(postId)) return
            actionRevision++
            val original = effectiveHasReacted(post)
            val originalCount = effectiveLikeCount(post)
            val toggled = !original
            putOverride(postId) {
                it.copy(hasReacted = toggled, likeCount = (originalCount + if (toggled) 1 else -1).coerceAtLeast(0))
            }
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (val result = repo.toggleLike(postId, liked = toggled)) {
                        is NetworkResult.Success ->
                            putOverride(postId) {
                                it.copy(hasReacted = result.data.liked, likeCount = result.data.likeCount)
                            }
                        is NetworkResult.Failure -> {
                            putOverride(postId) { it.copy(hasReacted = original, likeCount = originalCount) }
                            _toastMessage.value = "Couldn't update your reaction. Try again."
                        }
                    }
                } finally {
                    liking.remove(postId)
                    actionRevision++
                    rebuildLoadedState()
                }
            }
        }

        // ── Overflow actions ────────────────────────────────────────────

        /** "Pin to profile" / "Unpin from profile" on your own post (PRF step 5); a 4th pin shows the server's sentence. */
        fun toggleProfilePin(postId: String) {
            val pinned = loadedPosts.firstOrNull { it.id == postId }?.profilePinned ?: return
            if (!pinning.add(postId)) return
            viewModelScope.launch {
                try {
                    when (val result = repo.setProfilePin(postId, !pinned)) {
                        is NetworkResult.Success -> {
                            val now = result.data.profilePinned
                            loadedPosts = loadedPosts.map { if (it.id == postId) it.copy(profilePinned = now) else it }
                            _toastMessage.value = if (now) ProfilePinCopy.PINNED else ProfilePinCopy.UNPINNED
                            ProfileChanges.notifyChanged()
                            rebuildLoadedState()
                        }
                        is NetworkResult.Failure -> _toastMessage.value = result.error.displayMessage(ProfilePinCopy.FAILED)
                    }
                } finally {
                    pinning.remove(postId)
                }
            }
        }

        /**
         * `POST /api/posts/:id/save` — optimistic save toggle with rollback (RN `useFeedData.ts:126`). "Saved." comes
         * with "View", which opens My posts on the Saved tab (contract §5).
         */
        fun toggleSave(postId: String) {
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (!saving.add(postId)) return
            actionRevision++
            val original = effectiveIsSaved(post)
            putOverride(postId) { it.copy(isSaved = !original) }
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (val result = repo.toggleSave(postId, saved = !original)) {
                        is NetworkResult.Success -> {
                            putOverride(postId) { it.copy(isSaved = result.data.saved) }
                            if (result.data.saved) {
                                showToast(PulsePostCopy.SAVED, PulseToastAction.ViewSaved)
                            } else {
                                _toastMessage.value = PulsePostCopy.UNSAVED
                            }
                        }
                        is NetworkResult.Failure -> {
                            putOverride(postId) { it.copy(isSaved = original) }
                            _toastMessage.value = PulsePostCopy.SAVE_FAILED
                        }
                    }
                } finally {
                    saving.remove(postId)
                    actionRevision++
                    rebuildLoadedState()
                }
            }
        }

        /**
         * "Repost" / "Undo repost" in the chooser: `POST /api/posts/:id/share` with `shareType: "repost"` — optimistic
         * toggle, count and "reposted" line ("You reposted" at once, contract §1), rolled back on failure (RN
         * `useFeedData.ts:140`). The card stays where it is; the next read lists it at the top.
         */
        fun toggleRepost(postId: String) {
            _repostChooserPostId.value = null
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (!reposting.add(postId)) return
            actionRevision++
            val original = effectiveIsReposted(post)
            val originalCount = effectiveShareCount(post)
            val originalLine = effectiveRepostedBy(post)
            putOverride(postId) {
                it.copy(
                    isReposted = !original,
                    shareCount = (originalCount + if (original) -1 else 1).coerceAtLeast(0),
                    repostLine = RepostLine(originalLine.afterViewerRepost(!original)),
                )
            }
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (val result = repo.share(postId, shareType = "repost", reposted = !original)) {
                        is NetworkResult.Success -> {
                            val reposted = result.data.reposted ?: !original
                            putOverride(postId) {
                                it.copy(
                                    isReposted = reposted,
                                    shareCount = result.data.shareCount ?: originalCount,
                                    repostLine = RepostLine(originalLine.afterViewerRepost(reposted)),
                                )
                            }
                            _toastMessage.value = if (reposted) PulsePostCopy.REPOSTED else PulsePostCopy.REPOST_REMOVED
                        }
                        is NetworkResult.Failure -> {
                            putOverride(postId) {
                                it.copy(isReposted = original, shareCount = originalCount, repostLine = RepostLine(originalLine))
                            }
                            _toastMessage.value = PulsePostCopy.REPOST_FAILED
                        }
                    }
                } finally {
                    reposting.remove(postId)
                    actionRevision++
                    rebuildLoadedState()
                }
            }
        }

        /** A confirmed read replaces settled action values; an older read cannot undo a newer tap. */
        private fun reconcileActions(
            posts: List<FeedPost>,
            revision: Int,
        ) {
            if (revision != actionRevision) return
            posts.forEach { post ->
                if (post.id in liking || post.id in saving || post.id in reposting) return@forEach
                if (post.id !in overrides) return@forEach
                putOverride(post.id) {
                    it.copy(
                        hasReacted = null,
                        likeCount = null,
                        reactions = null,
                        isSaved = null,
                        isReposted = null,
                        shareCount = null,
                        repostLine = null,
                    )
                }
            }
        }

        private val sharingPosts = mutableSetOf<String>()

        /** Authorize on the server before handing a link to another app, including from an older saved feed. */
        fun shareExternally(
            postId: String,
            onReady: (String, () -> Unit) -> Boolean,
        ) {
            val actor = viewerId ?: return
            if (loadedPosts.firstOrNull { it.id == postId }?.canShareExternally != true || !sharingPosts.add(postId)) return
            viewModelScope.launch {
                try {
                    when (val result = repo.share(postId, shareType = "external", checkOnly = true)) {
                        is NetworkResult.Success -> {
                            if (viewerId == actor && loadedPosts.firstOrNull { it.id == postId }?.canShareExternally == true) {
                                val opened =
                                    result.data.canShare == true &&
                                        onReady("https://www.pantopus.com/posts/$postId") { recordCompletedShare(postId, actor) }
                                if (!opened) _toastMessage.value = "Couldn't share this post. Try again."
                            }
                        }
                        is NetworkResult.Failure ->
                            _toastMessage.value = result.error.displayMessage("Couldn't share this post. Try again.")
                    }
                } finally {
                    sharingPosts.remove(postId)
                }
            }
        }

        private fun recordCompletedShare(
            postId: String,
            actor: String,
        ) {
            if (viewerId != actor) return
            viewModelScope.launch {
                when (repo.share(postId, shareType = "external")) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure ->
                        if (viewerId == actor) _toastMessage.value = "Couldn't update the share count."
                }
            }
        }

        /**
         * `POST /api/posts/hide/:id` — drops the row immediately, restores
         * it if the call fails. "Post hidden." comes with "Undo" (contract §6).
         */
        fun hidePost(postId: String) {
            if (!hiding.add(postId)) return
            rememberHiddenRow(postId)
            // The hide is recorded app-wide (RN's `addHiddenPost`), so the
            // post stays gone on every other surface too.
            moderation.addHiddenPost(postId)
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (feedActions.hidePost(postId)) {
                        is NetworkResult.Success -> showToast(PulsePostCopy.HIDDEN, PulseToastAction.UndoHide(postId))
                        is NetworkResult.Failure -> {
                            hiddenRows.remove(postId)
                            moderation.removeHiddenPost(postId)
                            _toastMessage.value = PulsePostCopy.HIDE_FAILED
                            rebuildLoadedState()
                        }
                    }
                } finally {
                    hiding.remove(postId)
                }
            }
        }

        private val unhiding = mutableSetOf<String>()

        /** A row hidden here and where it stood (the row above it), so Undo puts it back in its place. */
        private data class HiddenRow(
            val post: FeedPost,
            val previousId: String?,
            val index: Int,
            val query: FeedQuery?,
        )

        private val hiddenRows = mutableMapOf<String, HiddenRow>()

        private fun rememberHiddenRow(postId: String) {
            val index = loadedPosts.indexOfFirst { it.id == postId }
            if (index < 0) return
            hiddenRows[postId] = HiddenRow(loadedPosts[index], loadedPosts.getOrNull(index - 1)?.id, index, lastQuery)
        }

        /**
         * Undo's row back where it was: a read since the hide (the hide marks the feed changed) may have dropped it or
         * listed it lower. Only into the list it was hidden from; on another query the next read decides.
         */
        private fun restoreHiddenRow(postId: String) {
            val row = hiddenRows.remove(postId) ?: return
            if (row.query != lastQuery) return
            val current = loadedPosts.firstOrNull { it.id == postId } ?: row.post
            val others = loadedPosts.filterNot { it.id == postId }
            val anchor = row.previousId?.let { id -> others.indexOfFirst { it.id == id } } ?: -1
            val at =
                when {
                    row.previousId == null -> 0
                    anchor >= 0 -> anchor + 1
                    else -> row.index.coerceAtMost(others.size)
                }
            loadedPosts = others.toMutableList().apply { add(at, current) }
        }

        /**
         * "Undo" on a hide (or on "Not helpful here"'s hide): `DELETE /api/posts/hide/:id`. The post leaves the app's
         * hidden list and its card comes back where it was at once; a failed call (an older server's 404 too) hides it
         * again and says so. The not-helpful flag itself stays.
         */
        fun undoHide(postId: String) {
            if (!unhiding.add(postId)) return
            dismissToast()
            restoreHiddenRow(postId)
            moderation.removeHiddenPost(postId)
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    if (feedActions.unhidePost(postId) is NetworkResult.Failure) {
                        moderation.addHiddenPost(postId)
                        _toastMessage.value = PulsePostCopy.UNDO_FAILED
                        rebuildLoadedState()
                    }
                } finally {
                    unhiding.remove(postId)
                }
            }
        }

        /**
         * `POST /api/posts/:id/not-helpful` (contract §7). A newer server also hides the post for the person
         * (`hidden: true`): the card leaves as a hide's does, with "Undo". An older server only counts the flag: the
         * card stays.
         */
        fun markNotHelpful(postId: String) {
            if (!markingNotHelpful.add(postId)) return
            viewModelScope.launch {
                try {
                    when (val result = feedActions.markNotHelpful(postId, _surface.value.moderationSurface)) {
                        is NetworkResult.Success ->
                            if (result.data.hidden) {
                                rememberHiddenRow(postId)
                                moderation.addHiddenPost(postId)
                                rebuildLoadedState()
                                showToast(PulsePostCopy.NOT_HELPFUL_HIDDEN, PulseToastAction.UndoHide(postId))
                            } else {
                                _toastMessage.value = PulsePostCopy.NOT_HELPFUL_KEPT
                            }
                        is NetworkResult.Failure -> _toastMessage.value = PulsePostCopy.NOT_HELPFUL_FAILED
                    }
                } finally {
                    markingNotHelpful.remove(postId)
                }
            }
        }

        /** `PATCH /api/posts/:id/solve` — author-only (RN `useFeedData.ts:202`). */
        fun markSolved(postId: String) {
            if (!solving.add(postId)) return
            viewModelScope.launch {
                try {
                    when (feedActions.markSolved(postId)) {
                        is NetworkResult.Success -> {
                            putOverride(postId) { it.copy(isSolved = true) }
                            _toastMessage.value = "Marked as solved."
                            rebuildLoadedState()
                        }
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't mark that solved."
                    }
                } finally {
                    solving.remove(postId)
                }
            }
        }

        /**
         * `POST /api/posts/seeded/:factId/dismiss` — optimistic removal
         * (RN `useFeedData.ts:194`).
         */
        fun dismissSeededFact(factId: String) {
            if (!dismissingFacts.add(factId)) return
            removedPostIds = removedPostIds + factId
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    if (feedActions.dismissSeededFact(factId) is NetworkResult.Failure) {
                        removedPostIds = removedPostIds - factId
                        rebuildLoadedState()
                    }
                } finally {
                    dismissingFacts.remove(factId)
                }
            }
        }

        /**
         * `POST /api/posts/mute` — mutes the post's author (user or
         * business) and strips every one of their rows from the list.
         */
        fun muteAuthor(postId: String) {
            _mutingPostId.value = null
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (isOwner(post) || post.isSeeded) return
            val businessId = post.businessAuthorId
            val entityType = if (businessId != null) FeedMuteEntityType.Business else FeedMuteEntityType.User
            val entityId = businessId ?: post.userId ?: return
            val muteKey = "${entityType.name}:$entityId"
            if (!mutingAuthors.add(muteKey)) return
            val name = post.creator?.displayName() ?: "this author"
            // App-wide: RN's `addMute` lives on the provider, so the author is
            // filtered on every surface, not just this one.
            moderation.addMute(entityType, entityId)
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (feedActions.mute(entityType, entityId)) {
                        is NetworkResult.Success -> _toastMessage.value = "Muted $name."
                        is NetworkResult.Failure -> {
                            moderation.removeMute(entityType, entityId)
                            _toastMessage.value = "Couldn't mute $name."
                            rebuildLoadedState()
                        }
                    }
                } finally {
                    mutingAuthors.remove(muteKey)
                }
            }
        }

        /**
         * `POST /api/posts/mute/topic` — mutes the post's type on this
         * surface and strips matching rows straight away.
         */
        fun muteTopic(postId: String) {
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (isOwner(post) || post.isSeeded) return
            val postType = post.postType?.takeIf { it.isNotEmpty() } ?: return
            val label = PulseIntent.fromPostType(postType).cardChipLabel
            val targetSurface = _surface.value
            val muteKey = "$postType:${targetSurface.backendSurface}"
            if (!mutingTypes.add(muteKey)) return
            moderation.addPostTypeMute(postType, targetSurface.backendSurface)
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (feedActions.muteTopic(postType, targetSurface.backendSurface)) {
                        is NetworkResult.Success ->
                            _toastMessage.value = "Muted $label on ${targetSurface.toggleLabel}."
                        is NetworkResult.Failure -> {
                            moderation.removePostTypeMute(postType, targetSurface.backendSurface)
                            _toastMessage.value = "Couldn't mute $label."
                            rebuildLoadedState()
                        }
                    }
                } finally {
                    mutingTypes.remove(muteKey)
                }
            }
        }

        /**
         * "Mute this topic" (Pulse build S4): `POST /api/posts/mute/topic` `{ topic }` mutes it everywhere until areas
         * arrive with S5. The topic's posts leave the list at once (and the chip, if it was the chosen one), and the
         * server leaves them out of every later read.
         */
        fun muteThisTopic(postId: String) {
            val post = loadedPosts.firstOrNull { it.id == postId } ?: return
            if (isOwner(post) || post.isSeeded) return
            val topic = PulseTopic.fromKey(post.topic) ?: return
            if (!mutingTopics.add(topic.key)) return
            mutedTopicKeys = mutedTopicKeys + topic.key
            if (_activeTopic.value == topic) selectTopic(null) else rebuildLoadedState()
            viewModelScope.launch {
                try {
                    when (feedActions.mutePulseTopic(topic.key)) {
                        is NetworkResult.Success -> _toastMessage.value = "${topic.label} muted."
                        is NetworkResult.Failure -> {
                            mutedTopicKeys = mutedTopicKeys - topic.key
                            _toastMessage.value = "Couldn't mute ${topic.label}."
                            rebuildLoadedState()
                        }
                    }
                } finally {
                    mutingTopics.remove(topic.key)
                }
            }
        }

        /** The preferences sheet unmuted [topicKey]: show its posts again and read the page. */
        fun topicUnmuted(topicKey: String) {
            mutedTopicKeys = mutedTopicKeys - topicKey
            refresh()
        }

        /**
         * `POST /api/posts/:id/report` — one of the `reportPostSchema`
         * reasons (`backend/routes/posts.js:3168`).
         */
        fun reportPost(
            postId: String,
            reason: String,
        ) {
            _reportingPostId.value = null
            if (!reporting.add(postId)) return
            viewModelScope.launch {
                try {
                    when (repo.report(postId, reason)) {
                        is NetworkResult.Success ->
                            _toastMessage.value = "Report sent. We'll review it shortly."
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't send that report."
                    }
                } finally {
                    reporting.remove(postId)
                }
            }
        }

        /**
         * `DELETE /api/posts/:id` — author-only, optimistic removal with
         * rollback (RN `useFeedData.ts:209`).
         */
        fun deletePost(postId: String) {
            _deletingPostId.value = null
            if (!deleting.add(postId)) return
            removedPostIds = removedPostIds + postId
            rebuildLoadedState()
            viewModelScope.launch {
                try {
                    if (repo.deletePost(postId) is NetworkResult.Failure) {
                        removedPostIds = removedPostIds - postId
                        _toastMessage.value = "Could not delete post."
                        rebuildLoadedState()
                    }
                } finally {
                    deleting.remove(postId)
                }
            }
        }

        // ── Fetch ───────────────────────────────────────────────────────

        /**
         * Reads the page after the rows on screen. A quiet first-page read (a store change, coming back) leaves it
         * running: only a list that was replaced meanwhile (a pull, a new query, a first page that didn't reach these
         * rows) drops it.
         */
        private fun fetchNextPage() {
            val cursorCreatedAt = nextCursorCreatedAt ?: return
            val cursorId = nextCursorId ?: return
            val cursorRankBucket = nextCursorRankBucket
            val generation = fetchGeneration
            val read = ++pageReads
            _loadMoreError.value = null
            _isLoadingMore.value = true
            viewModelScope.launch {
                var readsOn = false
                try {
                    // Later pages continue the first page's query: its area and filters.
                    val query = lastQuery ?: feedQuery(lastArea ?: resolvedArea())
                    if (read != pageReads) return@launch
                    when (
                        val result =
                            repo.feed(
                                surface = query.surface,
                                latitude = query.latitude,
                                longitude = query.longitude,
                                postType = query.postType,
                                cursorCreatedAt = cursorCreatedAt,
                                cursorId = cursorId,
                                topic = query.topic,
                                sportsMode = query.sportsMode,
                                eventKey = query.eventKey,
                                radiusMiles = query.radiusMiles,
                                cursorRankBucket = cursorRankBucket,
                            )
                    ) {
                        is NetworkResult.Success -> {
                            if (read != pageReads) return@launch
                            readsOn = appendPage(result.data, cursorId, generation)
                        }
                        is NetworkResult.Failure -> {
                            if (read != pageReads) return@launch
                            pageFailed(result.error.displayMessage("Couldn't load more posts."))
                        }
                    }
                } catch (error: NetworkError) {
                    if (read == pageReads) pageFailed(error.displayMessage("Couldn't load your viewing area. Try again."))
                } finally {
                    if (read == pageReads) _isLoadingMore.value = false
                }
                if (readsOn && read == pageReads) fetchNextPage()
            }
        }

        /**
         * Adds a page below the rows on screen. True when it showed nothing new while the server has more past it: it
         * crosses a long run of posts it leaves out (muted, hidden, politics) with short or empty pages, and with no new
         * last row to come into view and ask for more, the next page is read at once.
         */
        private fun appendPage(
            page: FeedResponse,
            cursorId: String,
            generation: Int,
        ): Boolean {
            acceptRestoredAsks(page.posts, generation)
            val shownBefore = visiblePosts().size
            val known = loadedPosts.map { it.id }.toSet()
            loadedPosts = loadedPosts + page.posts.filter { it.id !in known }
            applyPagination(page.pagination)
            rebuildLoadedState()
            val readsOn = hasMore && visiblePosts().size == shownBefore && nextCursorId != cursorId
            // Every page so far was left out, the first one included, and no more will come: the area is empty after all.
            if (!readsOn && loadedPosts.isEmpty() && _state.value is PulseFeedUiState.Loading) {
                _state.value = emptyState(noAreaSearched = false)
            }
            return readsOn
        }

        /**
         * A first page the server left empty while it crosses posts it leaves out (the skeleton stays up): reads on, or
         * says why it can't when that page was only the stored copy of a read that failed.
         */
        private fun readOnPastEmptyFirstPage(failure: NetworkError?) {
            if (_state.value !is PulseFeedUiState.Loading) return
            if (failure == null) {
                fetchNextPage()
            } else {
                _state.value = PulseFeedUiState.Error(failure.displayMessageOr("Couldn't load Pulse."))
            }
        }

        /** A page that couldn't load: the list's footer says so, or the screen while nothing is shown yet. */
        private fun pageFailed(message: String) {
            if (_state.value is PulseFeedUiState.Loading) {
                _state.value = PulseFeedUiState.Error(message)
            } else {
                _loadMoreError.value = message
            }
        }

        private fun applyPagination(pagination: app.pantopus.android.data.api.models.feed.FeedPagination?) {
            nextCursorCreatedAt = pagination?.nextCursor?.createdAt
            nextCursorId = pagination?.nextCursor?.id
            // The Sports lane orders by rank bucket first: its next page needs the bucket the cursor is in.
            nextCursorRankBucket = pagination?.nextCursor?.rankBucket
            hasMore = pagination?.hasMore == true && nextCursorCreatedAt != null
        }

        /** The list starts again from [posts]: held rows go, and a page read for the old rows is dropped when it lands. */
        private fun replaceList(posts: List<FeedPost>) {
            pageReads++
            _isLoadingMore.value = false
            _loadMoreError.value = null
            heldPosts = emptyList()
            heldFirstPage = null
            _newPostCount.value = 0
            loadedPosts = posts
        }

        /** A query no longer on show: nothing redraws its rows (a rebuild) or reads on from them (the next page). */
        private fun dropList() {
            replaceList(emptyList())
            applyPagination(null)
        }

        private fun visiblePosts(): List<FeedPost> =
            loadedPosts.filter { post ->
                post.id !in removedPostIds &&
                    post.id !in endedPostGenerations &&
                    moderation.isVisible(
                        postId = post.id,
                        userId = post.userId,
                        businessAuthorId = post.businessAuthorId,
                    ) &&
                    !moderation.isPostTypeMuted(post.postType, _surface.value.backendSurface) &&
                    (post.topic == null || post.topic !in mutedTopicKeys)
            }

        private fun rebuildLoadedState() {
            val visible = visiblePosts()
            if (visible.isEmpty()) {
                if (loadedPosts.isEmpty()) return
                _state.value = topicEmptyState() ?: PulseFeedUiState.Empty(
                    content =
                        _surface.value.emptyContent(
                            scopeLabel = scopeLabel,
                            hasActiveFilter = _activeIntent.value != PulseIntent.All,
                        ),
                )
                return
            }
            val query = _searchText.value.trim().lowercase()
            val matched =
                if (query.isEmpty()) {
                    visible
                } else {
                    visible.filter { post ->
                        post.content.orEmpty().lowercase().contains(query) ||
                            post.title.orEmpty().lowercase().contains(query) ||
                            (post.creator?.displayName() ?: "").lowercase().contains(query)
                    }
                }
            _state.value = PulseFeedUiState.Loaded(rows = matched.map(::projectCard))
        }

        /**
         * Reads the first page through the screens' store. A pull ([isRefresh]) reads now and keeps the posts on screen;
         * a [quiet] read (coming back) never blanks them; any other fetch is a new query (a filter, the surface, the area)
         * and shows that query's stored first page at once, or the skeleton.
         */
        private fun fetch(
            isRefresh: Boolean = false,
            quiet: Boolean = false,
        ) {
            val generation = ++fetchGeneration
            beginFeedRead(isRefresh, quiet)
            viewModelScope.launch {
                try {
                    // A pull reads the chosen area again too: it may have changed on another device.
                    val area = resolvedArea(force = isRefresh)
                    if (generation != fetchGeneration) return@launch
                    area.viewingLocation?.let(onViewingAreaResolved)
                    val query = feedQuery(area)
                    val revision = actionRevision
                    val stored = repo.feedFirstPageStored(query, force = isRefresh)
                    // A newer fetch (e.g. a filter tapped meanwhile) owns the list.
                    if (generation != fetchGeneration) return@launch
                    val response = stored.data
                    val failure = stored.failure
                    when {
                        // A failed read keeps the posts on screen, later pages too (the store's copy it returns holds
                        // only the first page); a pull says why.
                        failure != null && !failure.refusesStoredCopy && _state.value is PulseFeedUiState.Loaded &&
                            query == lastQuery -> {
                            if (isRefresh) _toastMessage.value = failure.displayMessageOr("Couldn't refresh Pulse.")
                        }
                        response != null -> {
                            if (failure == null && repo.feedFirstPageIsCurrent(query)) {
                                acceptRestoredAsks(response.posts, generation)
                                reconcileActions(response.posts, revision)
                            }
                            applyFirstPage(response, area, query, inPlace = !isRefresh)
                            readOnPastEmptyFirstPage(failure)
                            if (response.requiresViewingLocation == true) keepLookingForFix()
                        }
                        else -> {
                            // The error belongs to this query: the last one's rows can't come back under it.
                            dropList()
                            _state.value = PulseFeedUiState.Error(failure.displayMessageOr("Couldn't load Pulse."))
                        }
                    }
                } catch (error: NetworkError) {
                    if (generation == fetchGeneration) showAreaFailure(error, isRefresh)
                } finally {
                    if (generation == fetchGeneration) {
                        loading = false
                        _isRefreshing.value = false
                    }
                }
            }
        }

        private fun beginFeedRead(
            isRefresh: Boolean,
            quiet: Boolean,
        ) {
            if (!quiet) {
                heldPosts = emptyList()
                heldFirstPage = null
                _newPostCount.value = 0
                // A pull or a new query starts the list again; a quiet read keeps the rows, so a page read for them
                // goes on (and the next one may start meanwhile).
                pageReads++
                _isLoadingMore.value = false
                _loadMoreError.value = null
                loading = true
            }
            if (isRefresh) _isRefreshing.value = true
            if (!isRefresh && !quiet) {
                // A different query must recreate the list, including its page-boundary effects.
                _radiusSuggestion.value = null
                postsLoaded = false
                if (!showStoredFirstPage()) {
                    dropList()
                    _state.value = PulseFeedUiState.Loading
                }
            } else if (_state.value !is PulseFeedUiState.Loaded) {
                _state.value = PulseFeedUiState.Loading
            }
        }

        private fun showAreaFailure(
            error: NetworkError,
            isRefresh: Boolean,
        ) {
            val message = error.displayMessage("Couldn't load your viewing area. Try again.")
            if (_state.value !is PulseFeedUiState.Loaded ||
                error.refusesStoredCopy
            ) {
                dropList()
                _state.value = PulseFeedUiState.Error(message)
            } else if (isRefresh) {
                _toastMessage.value = message
            }
        }

        /**
         * Copy only the card the reader tapped, synchronously and within the shared store's lifetime: a row, or the post
         * a row quotes (its quoted card opens that post).
         */
        fun seedPostForOpen(postId: String) {
            val post =
                loadedPosts.firstOrNull { it.id == postId }
                    ?: loadedPosts.firstNotNullOfOrNull { row -> row.quotedPost?.post?.takeIf { it.id == postId } }
            post?.let(repo::seedDetail)
        }

        /** A fresh read after Close may return an Ask restored elsewhere (web, another phone); an older read cannot undo Close. */
        private fun acceptRestoredAsks(
            posts: List<FeedPost>,
            generation: Int,
        ) {
            posts.forEach { post ->
                val endedDuring = endedPostGenerations[post.id] ?: return@forEach
                if (generation > endedDuring && isOpenAsk(post, post.state == "solved")) {
                    endedPostGenerations.remove(post.id)
                    loadedPosts = loadedPosts.map { if (it.id == post.id) post else it }
                }
            }
        }

        /**
         * Own posts closed, deleted, archived or found gone on another screen leave this list at once, and come back when
         * restored from My posts: a quiet read keeps the rows on screen, so it would not drop them by itself.
         */
        private fun applyPostEventsFromElsewhere() {
            val (latest, events) = postsRefresh.postEventsAfter(postEventsSeen)
            postEventsSeen = latest
            if (events.isEmpty()) return
            events.forEach { event ->
                if (event.ended) endedPostGenerations[event.postId] = fetchGeneration else endedPostGenerations.remove(event.postId)
            }
            // Only the current query's rows are redrawn; a read still running or failed shows its own state.
            if (postsLoaded) rebuildLoadedState()
        }

        /**
         * Puts a first page on screen. [inPlace] (a quiet read of the query already on screen, with later pages loaded
         * below): the rows on screen take the server's counts and edits in place and the pages below stay.
         */
        private fun applyFirstPage(
            response: FeedResponse,
            area: FeedArea,
            query: FeedQuery,
            inPlace: Boolean,
        ) {
            lastArea = area
            updateFallbackAreaLabel(response.fallbackArea?.label, area)
            scopeLabel = response.posts.firstOrNull()?.locationName ?: scopeLabel
            val hasBothPages = loadedPosts.isNotEmpty() && response.posts.isNotEmpty()
            val mergesInPlace = inPlace && query == lastQuery && hasBothPages
            if (mergesInPlace && keepReadingPosition(response)) return
            replaceList(response.posts)
            lastQuery = query
            postsLoaded = true
            applyPagination(response.pagination)
            recomputeRadiusSuggestion()
            _state.value =
                when {
                    response.posts.isNotEmpty() -> PulseFeedUiState.Loaded(rows = emptyList())
                    // Every post at the top was left out (muted, hidden, politics): later pages say whether any remain.
                    hasMore -> PulseFeedUiState.Loading
                    else -> emptyState(noAreaSearched = response.requiresViewingLocation == true)
                }
            if (response.posts.isNotEmpty()) rebuildLoadedState()
        }

        /**
         * Merges a fresh first page into the rows on screen, keeping the reader's place. A page whose next page starts
         * outside those rows doesn't reach them: more posts came in than it holds, and merging would leave the posts in
         * between unread (or read later below older rows). At the top it replaces them instead (false); below the top it
         * waits whole for the reader to go back up.
         */
        private fun keepReadingPosition(response: FeedResponse): Boolean {
            val shownIds = loadedPosts.map { it.id }.toSet()
            val nextId = response.pagination?.nextCursor?.id
            val reachesShownRows = response.pagination?.hasMore != true || nextId == null || nextId in shownIds
            if (!reachesShownRows && readingAtTop) return false
            val incoming = response.posts.filter { it.id !in shownIds }
            if (readingAtTop) {
                heldPosts = emptyList()
                loadedPosts = (response.posts + loadedPosts).distinctBy { it.id }
            } else {
                heldFirstPage = response.takeUnless { reachesShownRows }
                val newFromOthers = incoming.filter { it.userId != viewerId }
                heldPosts = (newFromOthers + heldPosts).distinctBy { it.id }.take(MAX_HELD_POSTS)
                // Update known rows in their existing order: server ranking changes must not move the reading anchor.
                val refreshed = response.posts.associateBy { it.id }
                val confirmedRows = loadedPosts.map { refreshed[it.id] ?: it }
                loadedPosts = (incoming.filter { it.userId == viewerId } + confirmedRows).distinctBy { it.id }
            }
            _newPostCount.value = heldPosts.size
            if (!hasMore && reachesShownRows && response.pagination?.hasMore == true) applyPagination(response.pagination)
            rebuildLoadedState()
            return true
        }

        /** The stored first page for what is already known (no waiting), on screen at once. False without one. */
        private fun showStoredFirstPage(): Boolean {
            val area = storedArea() ?: return false
            val query = feedQuery(area)
            val copy = repo.feedFirstPageCopy(query) ?: return false
            area.viewingLocation?.let(onViewingAreaResolved)
            applyFirstPage(copy, area, query, inPlace = false)
            return true
        }

        /** [resolvedArea] without waiting: the explicit coordinates, the stored viewing location, or a known fix. */
        private fun storedArea(): FeedArea? {
            explicitCoordinates()?.let { (lat, lng) -> return FeedArea(lat, lng) }
            if (_surface.value == FeedSurface.Pulse) {
                // Without the stored area it isn't known whether one was chosen: no guess.
                val stored = viewingLocation.currentCopy() ?: return null
                stored.viewingLocation?.let { return FeedArea(it.latitude, it.longitude, it.radiusMiles, it) }
            }
            val coordinates = storedCoordinates() ?: locationProvider.cachedCoordinate()?.let { it.latitude to it.longitude }
            return coordinates?.let { (lat, lng) -> FeedArea(lat, lng) }
        }

        /** The first page's query for [area] and the current filters (coordinates rounded to about 110 m). */
        private fun feedQuery(area: FeedArea): FeedQuery =
            FeedQuery(
                surface = _surface.value.backendSurface,
                latitude = area.latitude?.let(StoreKeys::roundCoordinate),
                longitude = area.longitude?.let(StoreKeys::roundCoordinate),
                radiusMiles = area.radiusMiles,
                postType = if (isInSportsLane) null else _activeIntent.value.postType,
                topic = topicQueryValue(),
                sportsMode = if (isInSportsLane) _sportsMode.value.key else null,
                eventKey = if (isInSportsLane) resolvedEventKey() else null,
            )

        /**
         * A load with no posts. With no area searched, "be the first to share" or
         * "no posts within 100 mi" would mislead, so it asks for an area instead.
         */
        private fun emptyState(noAreaSearched: Boolean): PulseFeedUiState.Empty {
            if (!noAreaSearched) {
                return topicEmptyState() ?: PulseFeedUiState.Empty(
                    content =
                        _surface.value.emptyContent(
                            scopeLabel = scopeLabel,
                            hasActiveFilter = _activeIntent.value != PulseIntent.All,
                        ),
                )
            }
            _radiusSuggestion.value = null
            return PulseFeedUiState.Empty(content = FeedSurface.noAreaContent(), needsArea = true)
        }

        /**
         * A chosen topic with nothing in it says so and offers all topics again (S4.4). Sports keeps its own empty
         * state with the starter prompts.
         */
        private fun topicEmptyState(): PulseFeedUiState.Empty? {
            val topic = _activeTopic.value?.takeIf { _surface.value == FeedSurface.Pulse && it != PulseTopic.Sports } ?: return null
            return PulseFeedUiState.Empty(content = FeedSurface.topicEmptyContent(topic, scopeLabel), clearsTopic = true)
        }

        /**
         * Where the feed looks: the host's explicit coordinates, else (Nearby)
         * the area chosen in the context bar, else the device location — the
         * order web's `useFeedData` uses. Without the chosen area, Nearby sent
         * no coordinates when location was off and stayed empty however many
         * times an area was picked.
         */
        private suspend fun resolvedArea(force: Boolean = false): FeedArea =
            explicitCoordinates()?.let { (lat, lng) -> FeedArea(lat, lng) }
                ?: viewingArea(force)
                ?: (storedCoordinates() ?: awaitFreshCoordinates())?.let { (lat, lng) -> FeedArea(lat, lng) }
                ?: FeedArea(null, null)

        /**
         * With no area chosen the server names the place it fell back to. When the feed looked around the device
         * instead (location already allowed), the area bar says so rather than "Set an area".
         */
        private fun updateFallbackAreaLabel(
            serverLabel: String?,
            area: FeedArea,
        ) {
            val aroundDevice = area.viewingLocation == null && area.latitude != null && explicitCoordinates() == null
            _fallbackAreaLabel.value =
                serverLabel ?: "Near your location".takeIf { aroundDevice && _surface.value == FeedSurface.Pulse }
        }

        /** A failed read is not an absent selection: never silently fall back to a different area. */
        private suspend fun viewingArea(force: Boolean): FeedArea? {
            if (_surface.value != FeedSurface.Pulse) return null
            val chosen =
                when (val result = viewingLocation.current(force)) {
                    is NetworkResult.Success -> {
                        homeFallback = result.data.homes.any { it.latitude != null && it.longitude != null }
                        result.data.viewingLocation
                    }
                    is NetworkResult.Failure -> throw result.error
                } ?: return null
            return FeedArea(chosen.latitude, chosen.longitude, chosen.radiusMiles, chosen)
        }

        private fun explicitCoordinates(): Pair<Double, Double>? {
            val lat = latitude ?: return null
            val lng = longitude ?: return null
            return lat to lng
        }

        private fun storedCoordinates(): Pair<Double, Double>? {
            val lat = resolvedLatitude ?: return null
            val lng = resolvedLongitude ?: return null
            return lat to lng
        }

        private suspend fun awaitFreshCoordinates(): Pair<Double, Double>? {
            val cached = locationProvider.cachedCoordinate()
            // Only a Home to fall back to makes a short wait safe; without one, a slow fix is the only area there is.
            val fresh =
                cached ?: if (homeFallback && _surface.value == FeedSurface.Pulse) {
                    locationProvider.requestCurrent(timeoutMillis = PASSIVE_LOCATION_TIMEOUT_MILLIS)
                } else {
                    locationProvider.requestCurrent()
                }
            val coordinate = fresh ?: return null
            resolvedLatitude = coordinate.latitude
            resolvedLongitude = coordinate.longitude
            return coordinate.latitude to coordinate.longitude
        }

        /**
         * With location allowed, "Set an area" isn't the last word: a first fix can take longer than a read waits (GPS
         * alone, or indoors), and the prompt has nothing that reads again. Keeps looking, and reads again if the prompt is
         * still up when the fix comes. Without permission this ends at once.
         */
        private fun keepLookingForFix() {
            if (lateFix?.isActive == true) return
            lateFix =
                viewModelScope.launch {
                    val fix = locationProvider.requestCurrent(timeoutMillis = LATE_FIX_TIMEOUT_MILLIS) ?: return@launch
                    resolvedLatitude = fix.latitude
                    resolvedLongitude = fix.longitude
                    if ((_state.value as? PulseFeedUiState.Empty)?.needsArea == true) fetch()
                }
        }

        // ── Optimistic accessors ────────────────────────────────────────

        private fun putOverride(
            postId: String,
            transform: (PulsePostOverride) -> PulsePostOverride,
        ) {
            overrides = overrides + (postId to transform(overrides[postId] ?: PulsePostOverride()))
        }

        private fun effectiveIsSaved(post: FeedPost): Boolean = overrides[post.id]?.isSaved ?: post.userHasSaved

        private fun effectiveIsReposted(post: FeedPost): Boolean = overrides[post.id]?.isReposted ?: post.userHasReposted

        private fun effectiveShareCount(post: FeedPost): Int = overrides[post.id]?.shareCount ?: post.shareCount

        private fun effectiveRepostedBy(post: FeedPost): FeedRepostedBy? {
            val line = overrides[post.id]?.repostLine
            return if (line != null) line.value else post.repostedBy
        }

        private fun effectiveIsSolved(post: FeedPost): Boolean = overrides[post.id]?.isSolved ?: (post.state == "solved")

        private fun effectiveHasReacted(post: FeedPost): Boolean = overrides[post.id]?.hasReacted ?: post.userHasLiked

        private fun effectiveLikeCount(post: FeedPost): Int = overrides[post.id]?.likeCount ?: post.likeCount

        private fun effectiveReactions(post: FeedPost): PostReactionSummary = overrides[post.id]?.reactions ?: post.reactionSummary

        // ── Projection ──────────────────────────────────────────────────

        private fun projectCard(post: FeedPost): PulsePostCardContent =
            pulseCardContent(
                post = post,
                viewerId = viewerId,
                surface = _surface.value,
                live =
                    PulseCardLiveValues(
                        hasReacted = effectiveHasReacted(post),
                        likeCount = effectiveLikeCount(post),
                        reactions = effectiveReactions(post),
                        isSaved = effectiveIsSaved(post),
                        isReposted = effectiveIsReposted(post),
                        shareCount = effectiveShareCount(post),
                        isSolved = effectiveIsSolved(post),
                        keptOpen = post.id in keptOpenIds || !post.lifecycleMetadata?.keptOpenAt.isNullOrBlank(),
                        likePending = post.id in liking,
                        savePending = post.id in saving,
                        repostedBy = effectiveRepostedBy(post),
                    ),
            )

        private fun isOwner(post: FeedPost): Boolean = post.isOwnedBy(viewerId)
    }

/** A read's failure as people read it, or [fallback] when there is none (a read dropped by a wipe). */
private fun NetworkError?.displayMessageOr(fallback: String): String = this?.displayMessage(fallback) ?: fallback
