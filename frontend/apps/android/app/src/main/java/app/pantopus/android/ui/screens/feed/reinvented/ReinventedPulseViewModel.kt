package app.pantopus.android.ui.screens.feed.reinvented

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentBriefDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.api.models.reinvented.ReinventedBandDto
import app.pantopus.android.data.api.models.reinvented.ReinventedListItemDto
import app.pantopus.android.data.api.models.reinvented.ReinventedListResponse
import app.pantopus.android.data.api.models.reinvented.ReinventedStripResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.feed.FeedActionsRepository
import app.pantopus.android.data.feed.FeedModerationStore
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.PASSIVE_LOCATION_TIMEOUT_MILLIS
import app.pantopus.android.data.moments.MomentPostingOutcome
import app.pantopus.android.data.moments.MomentsPlayback
import app.pantopus.android.data.moments.MomentsPosting
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.ReinventedFilterQuery
import app.pantopus.android.data.pulse.ReinventedOwnNew
import app.pantopus.android.data.pulse.ReinventedOwnNewStore
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.pulse.ReinventedRepository
import app.pantopus.android.ui.screens.feed.pulse.PulseToastAction
import app.pantopus.android.ui.screens.feed.pulse.PulseToastActionFor
import app.pantopus.android.ui.screens.profile.ProfilePostCards
import app.pantopus.android.ui.screens.profile.ProfilePostTakeOut
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * "Pulse, reinvented" phase 1 (PHASE-1 §2 pieces 2 to 5; CONTRACT 6a): the one Pulse tab's list. One request draws the
 * first screen (`GET /api/reinvented/list`): the Moments that fade and the posts that stay, ordered by reach, with the
 * distance bands and the chips this place has. Only while `pulse_reinvented` is on for the person: a refusal
 * (`403 PULSE_REINVENTED_OFF`) turns the switch off and today's Pulse shows, and an older server (404) puts today's
 * Pulse back until it is asked again a minute later ([app.pantopus.android.data.pulse.ReinventedServer]). The strip and
 * the map's marks wait for the first page ([firstPage]), so nothing new competes with what opens the tab.
 *
 * Posts are today's Pulse cards with today's taps (reactions, Save, Repost, the post menu) through [cards], as on
 * Today's Around you; a Moment plays in today's viewer ([watch]).
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LongParameterList") // One list: its reads, its reach and filters, its place, and what plays from it.
class ReinventedPulseViewModel
    @Inject
    constructor(
        private val repository: ReinventedRepository,
        private val location: LocationProvider,
        private val moments: MomentsRepository,
        posts: PostsRepository,
        feedActions: FeedActionsRepository,
        moderation: FeedModerationStore,
        private val postsRefresh: PulsePostsRefreshNotifier,
        private val auth: AuthRepository,
        private val posting: MomentsPosting,
        private val ownNew: ReinventedOwnNewStore,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ReinventedPulseState())
        val state: StateFlow<ReinventedPulseState> = _state.asStateFlow()

        private val _toast = MutableStateFlow<String?>(null)

        /** What a card's tap left to say ("Saved."), for a few seconds. */
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private val _toastAction = MutableStateFlow<PulseToastActionFor?>(null)

        /** "Undo" beside "Post hidden.". */
        val toastAction: StateFlow<PulseToastActionFor?> = _toastAction.asStateFlow()

        private val _strip = MutableStateFlow<ReinventedStripResponse?>(null)

        /** Alive right now, over the list; read only after the list's first page ([readStrip]). */
        val strip: StateFlow<ReinventedStripResponse?> = _strip.asStateFlow()

        private val _firstPage = MutableStateFlow(false)

        /** The list's first page has arrived: the strip and the map's marks may be read now. */
        val firstPage: StateFlow<Boolean> = _firstPage.asStateFlow()

        private val viewerId: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** The signed-in person, for what is offered only under others' posts (CONTRACT 8f). */
        val viewer: String? get() = viewerId

        /** The posts' cards and what the viewer's taps did to them. */
        val cards: ProfilePostCards =
            ProfilePostCards(
                scope = viewModelScope,
                posts = posts,
                viewerId = { viewerId },
                onToast = { _toast.value = it },
                profileColors = false,
                onToastAction = { _toastAction.value = it.takeIf { shown -> shown.action is PulseToastAction.UndoHide } },
                takeOut =
                    ProfilePostTakeOut(
                        actions = feedActions,
                        moderation = moderation,
                        onHidden = { postsRefresh.notifyTakenOut(author = false) },
                        onMuted = { postsRefresh.notifyTakenOut(author = true) },
                    ),
            )

        private var reading: Job? = null
        private var stripJob: Job? = null
        private val deletingScheduled = mutableSetOf<String>()

        /** Where the list stands once the first page asked for now has come. */
        private var place = ReinventedPlace.Top

        /** When the first page on screen came. */
        private var readAt = 0L

        /** Where the phone is, when it already knows: the list asks around it, else around the person's home. */
        private var here: ReinventedPoint? = null

        /** Where the phone was for the first page on screen: its next pages name the same point, or the list starts over. */
        private var listedFrom: ReinventedPoint? = null

        init {
            viewModelScope.launch {
                moments.changes.collect {
                    if (_firstPage.value) {
                        refresh()
                        readStrip()
                    }
                }
            }
            viewModelScope.launch { postsRefresh.seen.collect { keepUpWith(it) } }
            viewModelScope.launch { postsRefresh.ended.collect { takeOut(it) } }
            viewModelScope.launch { postsRefresh.rewritten.collect { if (_firstPage.value) refresh() } }
            // Somebody muted: their Moments leave too. A hidden post's card has left by itself, and the list stays put.
            viewModelScope.launch {
                postsRefresh.takenOut.collect { author ->
                    if (author && _firstPage.value) {
                        refresh()
                        readStrip()
                    }
                }
            }
            // A new post only: `ticks` also fires for each reaction and save on a post's page, and reading again
            // there took the list back to its first page.
            viewModelScope.launch {
                postsRefresh.created.collect { created ->
                    val inCircle = created.toConnections
                    if (created.fromPulse) showOwn(created.postId, isMoment = false, inCircle) { moved -> postedLine(inCircle, moved) }
                    if (created.fromPulse || _firstPage.value) refresh()
                    if (_firstPage.value) readStrip()
                }
            }
            viewModelScope.launch {
                posting.outcomes.collect { outcome ->
                    val moment = (outcome as? MomentPostingOutcome.Live)?.moment?.takeIf { posting.isFromPulse(it.id) }
                    // A longer video's parts say nothing until the last one is up: that one is the new one.
                    val live = moment?.liveNotice() ?: return@collect
                    val inCircle = momentPoint(moment) == null
                    showOwn(moment.id, isMoment = true, inCircle) { moved -> if (moved) movedMomentLine(inCircle) else live }
                    refresh()
                }
            }
        }

        /** The person's own newest post or Moment, first in its list. */
        internal val own: ReinventedOwnNewStore get() = ownNew

        /**
         * The person's own new post or Moment, up now: the list it went to shows it first, from its top. On another list
         * (or in one circle) Pulse goes to that one, and the line says where it is ([line]: whether Pulse moved).
         */
        private fun showOwn(
            id: String,
            isMoment: Boolean,
            inCircle: Boolean,
            line: (moved: Boolean) -> String,
        ) {
            val reach = if (inCircle) CLOSE else AROUND
            val now = _state.value
            val moved = now.reach != reach || now.circleId != null
            ownNew.made(ReinventedOwnNew(id, isMoment, inCircle, line(moved)))
            place = ReinventedPlace.Top
            if (moved) goTo(reach, now.miles)
        }

        /** Answered or solved on its own page: the post's card says so on the way back, where it stands. */
        private fun keepUpWith(seen: PulsePostsRefreshNotifier.SeenPost) {
            val items = _state.value.items.withSeen(seen) ?: return
            _state.update { it.copy(items = items) }
            cards.show(items.mapNotNull { it.post }, readRevision = NOT_A_READ)
        }

        /** Deleted, closed or archived by the person, or found gone on its own page: its card leaves, the rest stays put. */
        private fun takeOut(postId: String) {
            if (ownNew.new.value?.id == postId) ownNew.forget()
            _state.update { it.copy(items = it.items.filterNot { item -> item.post?.id == postId }) }
        }

        fun dismissToast() {
            _toast.value = null
        }

        /**
         * The list from its first page (opening the tab, something new, Try again); [pulled] down by hand, from its top and
         * as it is, the person's own new post in its own place again.
         */
        fun refresh(pulled: Boolean = false) {
            if (pulled) {
                place = ReinventedPlace.Top
                ownNew.forget()
            }
            _state.update { it.copy(refreshing = it.items.isNotEmpty(), moreFailed = false) }
            reading?.cancel()
            reading = viewModelScope.launch { read(cursor = null) }
        }

        /**
         * Reads on until the list holds [row], at most [pages] more pages (2026-12-21: the first row of what the map shows, as
         * the sheet opens); how many it read. A list read a while ago, or before those rows were ([since]), is read again first:
         * it may lack the row for its age only.
         */
        suspend fun find(
            row: String,
            pages: Int,
            since: Long,
        ): Int {
            val holds = { _state.value.items.any { it.rowKey == row } }
            reading?.join()
            if (!holds() && (readAt < since || SystemClock.elapsedRealtime() - readAt > OLD_MS)) {
                refresh()
                reading?.join()
            }
            var read = 0
            while (!holds() && read < pages && _state.value.cursor != null) {
                loadNext()
                reading?.join()
                read += 1
            }
            return read
        }

        /**
         * Whether the list holds something of the reader's own area, for the sheet that opens (2026-12-22): by the answer for
         * the reach and the filters of now, waited for. Nothing, and read a while ago or never, it is asked again first.
         */
        suspend fun holdsNear(): Boolean {
            val onItsWay = !_state.value.answered
            _state.first { it.answered }
            if (!onItsWay && _state.value.nothingNear && SystemClock.elapsedRealtime() - readAt > OLD_MS) {
                refresh()
                _state.first { it.answered }
            }
            return !_state.value.nothingNear
        }

        /**
         * The map has found the phone at [point]: read from somewhere else (the app was open on the way there), Around me and
         * Alive right now are read again from there; whether they are. Another reach stays as it is.
         */
        fun readAround(point: ReinventedPoint?): Boolean {
            if (point == null || here?.near(point) == true) return false
            here = point
            _state.update { it.copy(here = point) }
            if (_state.value.reach == AROUND) refresh()
            readStrip()
            return true
        }

        /** The next page, as the end of what shows nears (in Explore, only when "Keep exploring?" is tapped). */
        fun loadMore() {
            val now = _state.value
            if (now.reach == EXPLORE && now.pause != null) return
            loadNext()
        }

        /** "Keep exploring?": Explore's next page. */
        fun keepExploring() = loadNext()

        private fun loadNext() {
            val now = _state.value
            val cursor = now.cursor ?: return
            if (now.loadingMore || now.load != ReinventedPulseState.Load.Loaded || reading?.isActive == true) return
            _state.update { it.copy(loadingMore = true, moreFailed = false) }
            reading = viewModelScope.launch { read(cursor) }
        }

        /** PHASE-5 B, the filters while any is on (CONTRACT 10a); null reads the list exactly as before. */
        private var filters: ReinventedFilterQuery? = null

        /**
         * The filters changed: the list reads again from its first page (the first read already carries them). Single
         * and multi-kind selections also drive the nearby sections displayed above the rows. [byPerson] false: the app
         * itself changed the time (posting turns Tonight back to All time), which keeps the new post first.
         */
        fun filter(
            query: ReinventedFilterQuery?,
            chip: String,
            kinds: List<String>,
            byPerson: Boolean = true,
        ) {
            if (query == filters && chip == _state.value.chip) return
            if (byPerson && reading != null) ownNew.forget()
            filters = query
            place = ReinventedPlace.Top
            _state.update { it.copy(chip = chip, filterKinds = kinds, filters = query) }
            // Before the list's first read nothing is asked again: that read carries them.
            if (reading != null) refresh()
        }

        fun pickChip(chip: String) {
            if (chip == _state.value.chip) return
            place = ReinventedPlace.Top
            _state.update { it.copy(chip = chip) }
            refresh()
        }

        /** The reach dial's choice: Close circle, or Around me within [miles]. Chips start again from All. */
        fun pickReach(
            reach: String,
            miles: Int,
        ) {
            val now = _state.value
            if (reach == now.reach && miles == now.miles && now.circleId == null) return
            ownNew.forget()
            goTo(reach, miles)
            refresh()
        }

        private fun goTo(
            reach: String,
            miles: Int,
        ) {
            place = ReinventedPlace.Top
            // Another reach is another list: it starts empty, so nothing of the last one shows under the new pill.
            _state.update {
                it.copy(
                    reach = reach,
                    miles = miles,
                    circleId = null,
                    circleName = null,
                    chip = ALL,
                    items = emptyList(),
                    cursor = null,
                    end = null,
                    pause = null,
                )
            }
        }

        /** Close circle, only one of the reader's circles (CONTRACT 8d): its people who are in. */
        fun pickCircle(
            id: String,
            name: String,
        ) {
            val now = _state.value
            if (now.reach == CLOSE && now.circleId == id) return
            ownNew.forget()
            place = ReinventedPlace.Top
            _state.update {
                it.copy(
                    reach = CLOSE,
                    circleId = id,
                    circleName = name,
                    chip = ALL,
                    items = emptyList(),
                    cursor = null,
                    end = null,
                    pause = null,
                )
            }
            refresh()
        }

        /** Alive right now (CONTRACT 6c), around the same place as the list; an answer that fails keeps the last one. */
        fun readStrip() {
            stripJob?.cancel()
            stripJob =
                viewModelScope.launch {
                    val answer = repository.strip(here) as? NetworkResult.Success ?: return@launch
                    _strip.value = answer.data
                    moments.noteScheduled(answer.data.scheduled)
                }
        }

        /** The Sky: the person's own Moments that share later, over the list with "Shares at 6:40 pm". */
        val scheduled = moments.scheduled

        /** Deletes one before its time; [onDone] hears whether it went. */
        fun deleteScheduled(
            id: String,
            onDone: (Boolean) -> Unit,
        ) {
            if (!deletingScheduled.add(id)) return
            viewModelScope.launch {
                try {
                    onDone(moments.delete(id) is NetworkResult.Success)
                } finally {
                    deletingScheduled.remove(id)
                }
            }
        }

        /** A Moment of the list or the strip plays in today's viewer; the screen then opens the viewer's route. */
        fun watch(moment: MomentDto) {
            moments.playback = MomentsPlayback(rings = listOf(moment.asRing(viewerId)), startIndex = 0, newOnly = false)
        }

        /** Several Moments (tonight's film, 8k) play one after another in today's viewer, oldest first. */
        fun watchRun(run: List<MomentDto>) {
            moments.playback = MomentsPlayback(rings = run.map { it.asRing(viewerId) }, startIndex = 0, newOnly = false)
        }

        /** A ring (a person's Moments, a ring on the map) plays in today's viewer. */
        fun watch(ring: MomentRingDto) {
            moments.playback = MomentsPlayback(rings = listOf(ring), startIndex = 0, newOnly = false)
        }

        /** A map group at one spot: its rings play one after another in today's viewer, each from its first new Moment. */
        fun watchRings(rings: List<MomentRingDto>) {
            moments.playback = MomentsPlayback(rings = rings, startIndex = 0, newOnly = false)
        }

        private suspend fun read(cursor: String?) {
            val start = _state.value
            if (cursor == null && start.items.isEmpty()) _state.update { it.copy(load = ReinventedPulseState.Load.Loading) }
            // A tap made while this read is out keeps its value over what the read brings.
            val revision = cards.actionRevision
            // On a first page only: a next page lists around the same point as its first, and while no fix came (indoors,
            // location off in the system) every page waited for one again.
            if (here == null && cursor == null) here = place()
            _state.update { it.copy(here = here) }
            val from = if (cursor == null) here else listedFrom
            if (start.reach == EXPLORE) return readExplore(cursor, from, revision)
            val answer =
                repository.list(
                    reach = start.reach,
                    miles = start.miles.takeIf { start.reach == AROUND },
                    chip = start.chip,
                    at = from.takeIf { start.reach == AROUND },
                    cursor = cursor,
                    circle = start.circleId.takeIf { start.reach == CLOSE },
                    filters = filters,
                    first = ownNew.first(circle = start.reach == CLOSE),
                )
            if (answer is NetworkResult.Failure && start.circleId != null && answer.error.circleGone) {
                // No longer in that circle (it ended, or they left): all their connections again.
                _state.update { it.copy(circleId = null, circleName = null, items = emptyList(), cursor = null) }
                return read(cursor = null)
            }
            when (answer) {
                is NetworkResult.Success -> show(answer.data, appending = cursor != null, revision = revision, from = from)
                is NetworkResult.Failure ->
                    // The next page belongs to a list that has changed: the first page again.
                    if (cursor != null && answer.error.cursorOver) read(cursor = null) else failed(cursor)
            }
        }

        /** A first page read [from] there came: where the list then stands. Read again after that, it keeps its place. */
        private fun takePlace(from: ReinventedPoint?): ReinventedPlace {
            readAt = SystemClock.elapsedRealtime()
            listedFrom = from
            return place.also { place = ReinventedPlace.Same }
        }

        /**
         * A read could not be made. A first page's: the map and the strip are let go all the same ([firstPage]); waiting
         * on a page that failed left Pulse with no pins and, at half, its loading tiles for good. A next page's: its row
         * offers to ask again ([ReinventedPulseState.moreFailed]) instead of turning for ever.
         */
        private fun failed(cursor: String?) {
            _state.update {
                it.copy(
                    loadingMore = false,
                    refreshing = false,
                    moreFailed = cursor != null,
                    load = if (it.items.isEmpty()) ReinventedPulseState.Load.Failed(FAILED) else it.load,
                )
            }
            if (cursor == null) _firstPage.value = true
        }

        /** Explore (CONTRACT 6f): the picked ten on the first page, then newest with variety, pausing at "Keep exploring?". */
        private suspend fun readExplore(
            cursor: String?,
            from: ReinventedPoint?,
            revision: Int,
        ) {
            when (val answer = repository.explore(from, cursor)) {
                is NetworkResult.Success -> {
                    val page = answer.data
                    val keep = { item: ReinventedListItemDto ->
                        (item.type == MOMENT && item.moment != null) || (item.type == POST && item.post != null)
                    }
                    val picked = page.picked.filter(keep)
                    val fresh = picked + page.items.filter(keep)
                    val appending = cursor != null
                    // One row per item, a first page's too: two rows with one key stop the list.
                    val items = (if (appending) _state.value.items + fresh else fresh).distinctBy { it.type + it.id }
                    val stands = if (appending) null else takePlace(from)
                    _state.update { now ->
                        now.copy(
                            answer = if (stands == null) now.answer else now.answer + 1,
                            place = stands ?: now.place,
                            items = items,
                            bands = emptyList(),
                            chips = listOf(ALL),
                            pickedCount = if (appending) now.pickedCount else picked.size,
                            cursor = page.nextCursor,
                            end = if (page.nextCursor == null) EXPLORE_END else null,
                            pause = page.pause,
                            followed = if (appending) now.followed else page.followed.filter(keep),
                            loadingMore = false,
                            refreshing = false,
                            moreFailed = false,
                            load = ReinventedPulseState.Load.Loaded,
                        )
                    }
                    cards.show(items.mapNotNull { it.post }, readRevision = revision)
                    _firstPage.value = true
                }
                is NetworkResult.Failure ->
                    if (cursor != null && answer.error.cursorOver) {
                        readExplore(cursor = null, from = from, revision = revision)
                    } else {
                        failed(cursor)
                    }
            }
        }

        private fun show(
            page: ReinventedListResponse,
            appending: Boolean,
            revision: Int,
            from: ReinventedPoint?,
        ) {
            // Only the two kinds this app draws: a Moment, or a post.
            val fresh = page.items.filter { (it.type == MOMENT && it.moment != null) || (it.type == POST && it.post != null) }
            val items = (if (appending) _state.value.items + fresh else fresh).distinctBy { it.type + it.id }
            val stands = if (appending) null else takePlace(from)
            _state.update { now ->
                now.copy(
                    answer = if (stands == null) now.answer else now.answer + 1,
                    place = stands ?: now.place,
                    items = items,
                    bands = if (appending) now.bands else page.bands,
                    chips = if (appending) now.chips else page.chips?.takeIf { it.isNotEmpty() } ?: listOf(ALL),
                    placeLabel = if (appending) now.placeLabel else page.place?.label,
                    needsPlace = page.needsPlace,
                    noPlaceCount = if (appending) now.noPlaceCount else page.noPlaceCount ?: 0,
                    noPlaceCountMore = if (appending) now.noPlaceCountMore else page.noPlaceCountMore,
                    cursor = page.nextCursor,
                    end = page.end,
                    pause = null,
                    pickedCount = 0,
                    loadingMore = false,
                    refreshing = false,
                    moreFailed = false,
                    load =
                        if (page.needsPlace && items.isEmpty()) {
                            ReinventedPulseState.Load.NeedsPlace
                        } else {
                            ReinventedPulseState.Load.Loaded
                        },
                )
            }
            cards.show(items.mapNotNull { it.post }, readRevision = revision)
            _firstPage.value = true
        }

        /** The phone's own place, when location is allowed and a fix comes at once; else none (the server uses the home). */
        private suspend fun place(): ReinventedPoint? {
            val fix = location.cachedCoordinate() ?: location.requestCurrent(PASSIVE_LOCATION_TIMEOUT_MILLIS) ?: return null
            return ReinventedPoint(fix.latitude, fix.longitude)
        }

        companion object {
            const val AROUND = "around"

            /** The band the server puts Explore's items under after a thin Around me (2026-11-30). */
            const val ELSEWHERE_BAND = "elsewhere"

            /** The bands of what isn't near: that one, and what has no place. */
            internal val NOT_NEAR = setOf(ELSEWHERE_BAND, "no_place")
            const val CLOSE = "close"
            const val EXPLORE = "explore"

            private const val EXPLORE_END = "That's everything for now."
            const val ALL = "all"
            const val MOMENT = "moment"
            const val POST = "post"

            /** Older than this, the list may lack what came since. */
            private const val OLD_MS = 60_000L
            private const val FAILED = "Couldn't load Pulse. Check your connection and try again."
        }
    }

/** What the new Pulse's list shows. */
data class ReinventedPulseState(
    val load: Load = Load.Loading,
    /** Close circle (`close`) or Around me (`around`). */
    val reach: String = ReinventedPulseViewModel.AROUND,
    val miles: Int = DEFAULT_MILES,
    /** Close circle narrowed to one of the reader's circles (CONTRACT 8d); null is all their connections. */
    val circleId: String? = null,
    val circleName: String? = null,
    val chip: String = ReinventedPulseViewModel.ALL,
    val filterKinds: List<String> = emptyList(),
    /** What it is filtered by, as it is asked; null with none on. */
    val filters: ReinventedFilterQuery? = null,
    val chips: List<String> = listOf(ReinventedPulseViewModel.ALL),
    /** The town's name, to the reader only. */
    val placeLabel: String? = null,
    /** The last answer: the server knows no place to list around (none sent, no home, none saved). It holds while it is asked again. */
    val needsPlace: Boolean = false,
    val items: List<ReinventedListItemDto> = emptyList(),
    /** Counts the first pages that came: another one takes these rows' place, and [place] says where the list then stands. */
    val answer: Int = 0,
    val place: ReinventedPlace = ReinventedPlace.Same,
    val bands: List<ReinventedBandDto> = emptyList(),
    val cursor: String? = null,
    /** "Caught up around you. Keep exploring?" on the last page. */
    val end: String? = null,
    val loadingMore: Boolean = false,
    /** The next page could not be read: its row offers "Couldn't load more · Try again" (as on iPhone). */
    val moreFailed: Boolean = false,
    /** Pulled down to read again, with the list still on screen. */
    val refreshing: Boolean = false,
    /** Explore: how many of the first items are "Today, elsewhere". */
    val pickedCount: Int = 0,
    /** Explore pauses here ("Keep exploring?") until the person asks for more. */
    val pause: String? = null,
    /** Explore's first page: items from the places the reader follows (phase 4, `feed/living/LivingPlaces.kt`). */
    val followed: List<ReinventedListItemDto> = emptyList(),
    /** Where the phone is, when it knows: for "380 ft away" beside a Moment with a row to itself. */
    val here: ReinventedPoint? = null,
    /** Around me's first page (2026-11-29): the reader's people's posts and Moments without a place, for the row at the end. */
    val noPlaceCount: Int = 0,
    val noPlaceCountMore: Boolean = false,
    /** The list is what the map shows (PHASE-6 B): moving the map, or searching a place, finds more. */
    val following: Boolean = false,
    /** Following the map: the plans' tickets on that part of it (the list holds posts and Moments only). */
    val plansHere: Int = 0,
    /** The key of the person's own new row, for the few seconds it stands out. */
    val standsOut: String? = null,
) {
    fun hasKindFilter(kind: String): Boolean = chip == kind || kind in filterKinds

    /**
     * Around me's rows hold nothing of the reader's own area (2026-12-22): no place is known, or none but Explore's "Alive
     * elsewhere" shelf and what has no place. Everything within reach says each row's distance: a notice for all of Pantopus,
     * or their own new post in front, has none. What the map shows says it only near the reader.
     */
    val nothingNear: Boolean
        get() = needsPlace || items.none { it.band !in ReinventedPulseViewModel.NOT_NEAR && (following || it.band != null) }

    /** No first page is on its way: the last one asked for came, or could not be read. */
    val answered: Boolean
        get() = load != Load.Loading && !refreshing

    /** More pages come by themselves: there is a next one, Explore isn't pausing, and the last one asked for came. */
    val growing: Boolean
        get() = cursor != null && pause == null && !moreFailed

    /** Explore has more and waits for "Keep exploring?". */
    val pausedForMore: Boolean
        get() = inExplorePause && cursor != null && !loadingMore

    private val inExplorePause: Boolean get() = reach == ReinventedPulseViewModel.EXPLORE && pause != null

    sealed interface Load {
        data object Loading : Load

        data object Loaded : Load

        /** Around me with no place at all: ask for one, as today's Pulse does. */
        data object NeedsPlace : Load

        data class Failed(
            val message: String,
        ) : Load
    }

    companion object {
        const val DEFAULT_MILES = 25
    }
}

/** What Pulse says of a post just made: where it went, and that the list is another one when it had to change ([moved]). */
internal fun postedLine(
    toConnections: Boolean,
    moved: Boolean,
): String =
    when {
        toConnections -> "Posted to your connections. It's here under Connections."
        moved -> "Posted for people near you. It's here in Around me."
        else -> "Posted. People near you can see it."
    }

/** The same of a Moment, once the list had to change for it. */
internal fun movedMomentLine(inCircle: Boolean): String =
    "Your Moment is live. It's here ${if (inCircle) "under Connections" else "in Around me"}."

/** One Moment as a ring of its own, to play it in today's viewer without reading it again. */
internal fun MomentDto.asRing(viewerId: String?): MomentRingDto =
    MomentRingDto(
        id = "single_$id",
        author = author,
        latitude = latitude ?: 0.0,
        longitude = longitude ?: 0.0,
        placeLabel = placeLabel,
        moments = listOf(MomentBriefDto(id, kind, createdAt, expiresAt, seen)),
        unseenCount = if (seen) 0 else 1,
        newestAt = createdAt,
        mine = viewerId != null && author.id == viewerId,
    )

/**
 * CONTRACT 8d: the list for a circle answered `404 CIRCLE_NOT_FOUND` (the reader is no longer in it). A 404 reaches the
 * app without its body, so any 404 for a circle's list means that.
 */
private val NetworkError.circleGone: Boolean
    get() = this == NetworkError.NotFound || serverCode == "CIRCLE_NOT_FOUND"

/** A next page asked for with a place in a list that isn't the same any more (its starting point or its order changed). */
internal val NetworkError.cursorOver: Boolean
    get() = serverCode == "INVALID_CURSOR"
