@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.graphics.Point
import android.os.SystemClock
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.reinvented.ReinventedListItemDto
import app.pantopus.android.data.api.models.reinvented.ReinventedListResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.feed.FeedActionsRepository
import app.pantopus.android.data.feed.FeedModerationStore
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedFilterQuery
import app.pantopus.android.data.pulse.ReinventedOwnNewStore
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.pulse.ReinventedRepository
import app.pantopus.android.ui.screens.feed.pulse.PulseToastAction
import app.pantopus.android.ui.screens.feed.pulse.PulseToastActionFor
import app.pantopus.android.ui.screens.profile.ProfilePostCards
import app.pantopus.android.ui.screens.profile.ProfilePostTakeOut
import app.pantopus.android.ui.theme.PantopusColors
import com.google.android.gms.maps.model.CameraPosition
import com.google.maps.android.compose.CameraPositionState
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import timber.log.Timber
import javax.inject.Inject
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/*
 * PHASE-6 B (the founder's point 8): at peek and half the list shows what is on the map now, the part of the map not
 * under the top line or the sheet, in the whole list's order and bands from the person's own place (2026-12-21; it was
 * nearest the map's middle first, CONTRACT 11a, and every move of the map reshuffled it). When the map comes to rest
 * (250 ms without a move) the list is asked again for the new area, and the first row on screen keeps its place while the
 * new area holds it; one read at a time: a read in flight is dropped and its answer thrown away. The old rows stay, dimmed to 60%, until the new ones are there, with no spinner and no empty flash;
 * after 2 seconds without an answer, or on a failure, they stop being dimmed and the sheet's header offers "Couldn't
 * refresh · Try again" (PHASE-6 H). The last answer for each of the last 20 areas is kept for the visit: an area seen
 * before shows its kept rows at once and refreshes quietly behind them. At full the list is the reach's whole list, as
 * before, unless the map was left away from the person's own place ([rememberAwayFromOwnPlace]) or the whole list has nothing
 * near ([ReinventedOpening], 2026-12-22). Without a place, opened from the row at the list's end, adds what has no location
 * (11b; 2026-11-29).
 */

/** What the following list shows: the rows as the list draws them, how many the map holds there, and whether it is old. */
data class ReinventedFollowState(
    val list: ReinventedPulseState = ReinventedPulseState(),
    /** "23 here": the box's count on its first page; null until one came. */
    val count: Int? = null,
    /** The map's cap was reached: "200+ here". */
    val countMore: Boolean = false,
    /** A read for a new area is out: the rows on screen are the last area's (drawn at 60%, the count dimmed too). */
    val stale: Boolean = false,
    /** The last read failed or took over 2 seconds: the last rows stay, and the header offers to try again. */
    val failed: Boolean = false,
    /** The area the rows shown were read for; null until a first page came. */
    val box: ReinventedBox? = null,
)

@HiltViewModel
@Suppress("TooManyFunctions") // One list: the map it follows, its reads, its place and its filters.
class ReinventedFollowViewModel
    @Inject
    constructor(
        private val repository: ReinventedRepository,
        posts: PostsRepository,
        feedActions: FeedActionsRepository,
        moderation: FeedModerationStore,
        private val moments: MomentsRepository,
        private val postsRefresh: PulsePostsRefreshNotifier,
        private val auth: AuthRepository,
        private val ownNew: ReinventedOwnNewStore,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ReinventedFollowState())
        val state: StateFlow<ReinventedFollowState> = _state.asStateFlow()

        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private val _toastAction = MutableStateFlow<PulseToastActionFor?>(null)

        /** "Undo" beside "Post hidden.". */
        val toastAction: StateFlow<PulseToastActionFor?> = _toastAction.asStateFlow()

        private val _searched = MutableStateFlow<ReinventedSearchedPlace?>(null)

        /** A place searched in the lens (2026-11-29): the list lists it, at full too. Kept for the visit (Back finds it). */
        val searched: StateFlow<ReinventedSearchedPlace?> = _searched.asStateFlow()

        /** From the pick until a rest with the place in view: the rests on the way there never drop it. */
        private var flying = false

        /** A place picked in the lens: the map is flying there, and its list starts at the top, under the place's own row. */
        fun search(place: ReinventedSearchedPlace) {
            _searched.value = place
            flying = true
            takesOff()
            this.place = ReinventedPlace.Top
        }

        private val _flyHome = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** ✕ on the place's pill: the map flies back to the person's own place. */
        val flyHome: SharedFlow<Unit> = _flyHome.asSharedFlow()

        /** ✕ (then [home]: the map flies back to the person's own place), My place, or another reach: the place goes. */
        fun clearPlace(home: Boolean = false) {
            _searched.value = null
            flying = false
            if (home) _flyHome.tryEmit(Unit)
        }

        private val viewerId: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** The posts' cards (today's Pulse cards and taps), as the whole list has its own. */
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

        private var box: ReinventedBox? = null

        /** A part of the map has been listed in this visit, or is being read. */
        val followed: Boolean get() = box != null

        /** The person's own place, the one the whole list is read from; null: the server's own idea of it. */
        private var at: ReinventedPoint? = null

        /** The point the rows on screen were read from: their next pages name the same one, or the list starts over. */
        private var listedFrom: ReinventedPoint? = null

        /** The first row on screen, as the list drawn says: the one that keeps its place when the area is read. */
        var standing: () -> String? = { null }

        /** Where the list stands once the first page asked for now has come. */
        private var place = ReinventedPlace.Top

        /** Pulse itself, or a tap, is taking the map to another place ([takesOff]): the list there starts at its top. */
        var arriving = false
            private set

        /** The map is moving: by hand, a throw that goes on, or a flight. */
        private var moving = false

        private val _settled = MutableStateFlow(true)

        /** The map stands still, and the rows are of the part where it stands (they may be read again quietly). */
        val settled: StateFlow<Boolean> = _settled.asStateFlow()

        private val _idle = MutableStateFlow(true)

        /** The map stands still, and no read is out. */
        val idle: StateFlow<Boolean> = _idle.asStateFlow()

        /** When the first page on screen came. */
        var readAt = 0L
            private set
        private var chip: String = ReinventedPulseViewModel.ALL
        private var filters: ReinventedFilterQuery? = null
        private var on = false
        private var reading: Job? = null

        /** Which read is the newest: an answer to any other is thrown away. */
        private var serial = 0

        /** When the map came to rest (or the list was asked again), for the timing line. */
        private var restedAt = 0L

        /** The first page of each area read in this visit, by area, chip and filters. */
        private val kept = LinkedHashMap<String, ReinventedListResponse>()

        init {
            viewModelScope.launch {
                moments.changes.collect {
                    kept.clear()
                    if (on) refresh()
                }
            }
            viewModelScope.launch { postsRefresh.seen.collect { keepUpWith(it) } }
            viewModelScope.launch { postsRefresh.ended.collect { takeOut(it) } }
            viewModelScope.launch {
                postsRefresh.rewritten.collect {
                    kept.clear()
                    if (on) refresh()
                }
            }
            viewModelScope.launch {
                postsRefresh.takenOut.collect { author ->
                    kept.clear()
                    if (author && on) refresh()
                }
            }
            // A new post only (`ticks` also fires for each reaction and save on a post's page).
            viewModelScope.launch {
                postsRefresh.created.collect {
                    kept.clear()
                    if (on) refresh()
                }
            }
            // The person's own new post, first in this list too, from its top; forgotten, no area is kept with it first.
            viewModelScope.launch {
                ownNew.new.map { it?.takeIf { own -> !own.inCircle }?.id }.distinctUntilChanged().drop(1).collect { first ->
                    kept.clear()
                    if (first != null) refresh(fromTop = true)
                }
            }
            viewModelScope.launch {
                auth.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .drop(1)
                    .collect { kept.clear() }
            }
        }

        /** Answered or solved on its own page: the post's card says so on the way back, where it stands. */
        private fun keepUpWith(seen: PulsePostsRefreshNotifier.SeenPost) {
            val items = _state.value.list.items.withSeen(seen) ?: return
            kept.clear()
            _state.update { it.copy(list = it.list.copy(items = items)) }
            cards.show(items.mapNotNull { it.post }, readRevision = NOT_A_READ)
        }

        /** Ended by the person, or found gone on its own page: its card leaves at once, and the area is counted again. */
        private fun takeOut(postId: String) {
            kept.clear()
            _state.update { it.copy(list = it.list.copy(items = it.list.items.filterNot { item -> item.post?.id == postId })) }
            if (on) refresh()
        }

        fun dismissToast() {
            _toast.value = null
        }

        /** Following starts (peek or half, Around me) or stops (full, Close circle, Explore, My Atlas). */
        fun follow(now: Boolean) {
            if (now == on) return
            on = now
            if (on) readSoon(waitMs = 0L)
        }

        /** The map leaves for another place: the closest posts, where the person is, a place searched. */
        fun takesOff() {
            arriving = true
        }

        /** The person's hand has the map: the first row on screen keeps its place again, where the new part holds it. */
        fun handMoves() {
            arriving = false
        }

        /** The map began to move, or came to rest (and its new part, if any, is asked for). */
        fun mapMoves(on: Boolean) {
            moving = on
            settle()
        }

        private fun settle() {
            _settled.value = !moving && (!busy || _state.value.box == box)
            _idle.value = !moving && !busy
        }

        /** The map came to rest on [next], its part not under the top line or the sheet. [anyway]: also while not following. */
        fun moved(
            next: ReinventedBox,
            anyway: Boolean = false,
        ) {
            val arrives = arriving
            arriving = false
            // The place searched: kept while in view; once the person pans it out of view, it goes.
            _searched.value?.let { place ->
                if (next.holds(place)) {
                    flying = false
                } else if (!flying) {
                    clearPlace()
                }
            }
            if (next == box) return
            // The first area is read at once: nothing is on screen to settle.
            val first = box == null
            box = next
            place = if (arrives || place == ReinventedPlace.Top) ReinventedPlace.Top else ReinventedPlace.Row
            restedAt = SystemClock.elapsedRealtime()
            readSoon(waitMs = if (first) 0L else SETTLE_MS, anyway)
        }

        /** The whole list is read from [point]: so is this one, and every area again. */
        fun readFrom(point: ReinventedPoint?) {
            if (point == at) return
            at = point
            kept.clear()
            readSoon(waitMs = 0L)
        }

        /** The chip or the filters changed (PHASE-5 B, with Without a place). */
        fun filter(
            query: ReinventedFilterQuery?,
            chip: String,
            kinds: List<String>,
        ) {
            if (query == filters && chip == this.chip) return
            filters = query
            this.chip = chip
            place = ReinventedPlace.Top
            _state.update { it.copy(list = it.list.copy(filterKinds = kinds)) }
            readSoon(waitMs = 0L)
        }

        /** Read the area again (something new, "Try again"); [fromTop]: pulled down by hand, or the person's own new post. */
        fun refresh(fromTop: Boolean = false) {
            if (fromTop) place = ReinventedPlace.Top
            restedAt = SystemClock.elapsedRealtime()
            readSoon(waitMs = 0L)
        }

        /** The area's rows are still on their way. */
        val busy: Boolean get() = reading?.isActive == true

        /** Reads on until the area's list holds one of [rows], at most [pages] more pages; whether it does. */
        suspend fun find(
            rows: Set<String>,
            pages: Int,
        ): Boolean {
            val holds = { _state.value.list.items.any { it.rowKey in rows } }
            reading?.join()
            var read = 0
            while (!holds() && read < pages && _state.value.list.cursor != null) {
                loadMore()
                reading?.join()
                read += 1
            }
            return holds()
        }

        /** The next page of the same area. */
        fun loadMore() {
            val now = _state.value
            // The area the rows are of: the map may have moved on, with its own read still to come or failed.
            val area = now.box ?: return
            val cursor = now.list.cursor ?: return
            val from = listedFrom
            if (now.list.loadingMore || reading?.isActive == true) return
            val mine = serial
            _state.update { it.copy(list = it.list.copy(loadingMore = true, moreFailed = false)) }
            val revision = cards.actionRevision
            reads {
                val answer = repository.listInBox(area, from, chip, filters, cursor, ownNew.first(circle = false))
                if (serial != mine) return@reads
                when (answer) {
                    is NetworkResult.Success -> show(answer.data, appending = true, revision = revision, area = area, from = from)
                    is NetworkResult.Failure -> moreFailed(answer.error)
                }
            }
        }

        private fun reads(read: suspend CoroutineScope.() -> Unit) {
            reading = viewModelScope.launch(block = read).also { it.invokeOnCompletion { settle() } }
            settle()
        }

        private fun moreFailed(error: NetworkError) {
            _state.update { it.copy(list = it.list.copy(loadingMore = false, moreFailed = true)) }
            if (!error.cursorOver) return
            // The next page belongs to a list that has changed: the first page again.
            kept.clear()
            viewModelScope.launch { refresh() }
        }

        private fun readSoon(
            waitMs: Long,
            anyway: Boolean = false,
        ) {
            if (!on && !anyway) return
            val area = box ?: return
            reading?.cancel()
            // A next page dropped with it is no longer on its way: left set, a first page that then failed kept the list
            // from ever asking for more.
            if (_state.value.list.loadingMore) _state.update { it.copy(list = it.list.copy(loadingMore = false)) }
            val mine = ++serial
            val from = at
            val id = key(area)
            val seen = kept[id]?.takeUnless { lacksRow(it, area) }
            if (seen != null) {
                // Seen before in this visit: its rows at once, refreshed quietly behind them.
                show(seen, appending = false, revision = cards.actionRevision, area = area, from = from)
            } else if (_state.value.list.items.isNotEmpty()) {
                _state.update { it.copy(stale = true, failed = false) }
            }
            reads {
                if (waitMs > 0) delay(waitMs)
                val revision = cards.actionRevision
                // After 2 seconds without an answer the last rows stop being dimmed and the header offers to try again.
                val slow =
                    launch {
                        delay(SLOW_MS)
                        if (serial == mine) _state.update { it.copy(stale = false, failed = it.list.items.isNotEmpty()) }
                    }
                val first = repository.listInBox(area, from, chip, filters, cursor = null, first = ownNew.first(circle = false))
                slow.cancel()
                val answer = withTimeoutOrNull(SLOW_MS) { readTo(first, area, from) } ?: first
                if (serial != mine) return@reads
                when (answer) {
                    is NetworkResult.Success -> {
                        kept.remove(id)
                        kept[id] = answer.data
                        while (kept.size > KEPT_AREAS) kept.remove(kept.keys.first())
                        readAt = SystemClock.elapsedRealtime()
                        show(answer.data, appending = false, revision = revision, area = area, from = from)
                        Timber.tag(TIMING).d("follow rows sinceRest=%d", SystemClock.elapsedRealtime() - restedAt)
                    }
                    is NetworkResult.Failure ->
                        _state.update {
                            if (it.list.items.isEmpty()) {
                                it.copy(stale = false, list = it.list.copy(load = ReinventedPulseState.Load.Failed(FAILED)))
                            } else {
                                it.copy(stale = false, failed = true)
                            }
                        }
                }
            }
        }

        /** The list keeps its place, and [page] of [area] lacks the row it stands at, though that row lies in there. */
        private fun lacksRow(
            page: ReinventedListResponse,
            area: ReinventedBox,
        ): Boolean {
            val row = standing().takeIf { place != ReinventedPlace.Top } ?: return false
            val there = _state.value.list.items.firstOrNull { it.rowKey == row }?.point ?: return false
            return area.holds(there) && page.items.none { it.rowKey == row }
        }

        /**
         * [first], an area's first page; with as many more in one as it takes to hold the row the list stands at ([lacksRow];
         * a pin's can be far down), at most [MORE_PAGES]. Not there after all: the first page alone.
         */
        private suspend fun readTo(
            first: NetworkResult<ReinventedListResponse>,
            area: ReinventedBox,
            from: ReinventedPoint?,
        ): NetworkResult<ReinventedListResponse> {
            var all = (first as? NetworkResult.Success)?.data ?: return first
            var pages = 0
            while (lacksRow(all, area)) {
                val cursor = all.nextCursor?.takeIf { pages < MORE_PAGES } ?: return first
                val answer = repository.listInBox(area, from, chip, filters, cursor, ownNew.first(circle = false))
                val next = answer as? NetworkResult.Success ?: return first
                all = all.copy(items = all.items + next.data.items, nextCursor = next.data.nextCursor, end = next.data.end)
                pages += 1
            }
            return NetworkResult.Success(all)
        }

        private fun show(
            page: ReinventedListResponse,
            appending: Boolean,
            revision: Int,
            area: ReinventedBox,
            from: ReinventedPoint?,
        ) {
            listedFrom = from
            val fresh = page.items.filter { it.drawable }
            // Read again after that, the same area keeps the list's place.
            val stands = if (appending) null else place.also { place = ReinventedPlace.Same }
            _state.update { now ->
                // One row per item, a first page's too: two rows with one key stop the list.
                val items = (if (appending) now.list.items + fresh else fresh).distinctBy { it.type + it.id }
                now.copy(
                    count = if (appending) now.count else page.count,
                    countMore = if (appending) now.countMore else page.countMore,
                    box = area,
                    stale = false,
                    failed = false,
                    list =
                        now.list.copy(
                            load = ReinventedPulseState.Load.Loaded,
                            reach = ReinventedPulseViewModel.AROUND,
                            chip = chip,
                            answer = if (stands == null) now.list.answer else now.list.answer + 1,
                            place = stands ?: now.list.place,
                            items = items,
                            bands = if (appending) now.list.bands else page.bands,
                            noPlaceCount = if (appending) now.list.noPlaceCount else page.noPlaceCount ?: 0,
                            noPlaceCountMore = if (appending) now.list.noPlaceCountMore else page.noPlaceCountMore,
                            following = true,
                            cursor = page.nextCursor,
                            end = page.end,
                            loadingMore = false,
                            refreshing = false,
                            moreFailed = false,
                        ),
                )
            }
            cards.show(_state.value.list.items.mapNotNull { it.post }, readRevision = revision)
        }

        /** An area to the map's own precision (five places), with what was asked of it. */
        private fun key(area: ReinventedBox): String =
            listOf(area.south, area.west, area.north, area.east).joinToString(",") { (it * PLACES).roundToLong().toString() } +
                "|$chip|$filters"

        private companion object {
            const val SETTLE_MS = 250L
            const val SLOW_MS = 2_000L
            const val KEPT_AREAS = 20
            const val TIMING = "ISPerf"
            const val PLACES = 100_000.0
            const val FAILED = "Couldn't load what's on the map. Check your connection and try again."
        }
    }

/**
 * The map was left away from the person's own place (founder, 2026-12-04): the part of it the list last read does not
 * hold where the map opens on them (the phone's place, else their home), or where the phone was when everything within
 * reach was read ([here]). A phone's full list then keeps that part of the map, with "Back to where I am" at its top,
 * instead of the reach's whole list around them. False until both are known.
 */
@Composable
internal fun rememberAwayFromOwnPlace(
    here: ReinventedPoint?,
    mapModel: ReinventedMapViewModel,
    followModel: ReinventedFollowViewModel,
): Boolean {
    val isAway = { map: ReinventedMapState, follow: ReinventedFollowState ->
        val own = map.center ?: here
        own != null && follow.box?.holds(own) == false
    }
    val away =
        remember(here, mapModel, followModel) { combine(mapModel.state, followModel.state, isAway).distinctUntilChanged() }
    val now = remember(here, mapModel, followModel) { isAway(mapModel.state.value, followModel.state.value) }
    return away.collectAsStateWithLifecycle(initialValue = now).value
}

/** A pin's height and width on the map (its picture, 46 dp), for the part of the map the list follows. */
private val PIN_REACH = 46.dp

/** A Moment or a post the list can draw. */
private val ReinventedListItemDto.drawable: Boolean
    get() =
        (type == ReinventedPulseViewModel.MOMENT && moment != null) || (type == ReinventedPulseViewModel.POST && post != null)

/**
 * The plans' tickets on the part of the map the list follows ([box]). The list holds posts and Moments, so its count and
 * its empty note name them, never "nothing here" beside a ticket on the map.
 */
internal fun reinventedPlansIn(
    items: List<ReinventedMapItem>,
    box: ReinventedBox?,
): Int {
    box ?: return 0
    return items.count { it is ReinventedMapItem.Ticket && it.latitude in box.south..box.north && it.longitude in box.west..box.east }
}

/**
 * The peek line's count: "23 here", "200+ here"; [plans] the tickets on the map there ([reinventedPlansIn]), [left] the
 * posts of this read that were hidden since, or whose author was muted.
 */
internal fun reinventedFollowLine(
    state: ReinventedFollowState,
    time: String,
    plans: Int = 0,
    left: Int = 0,
): String? {
    val count = ((state.count ?: return null) - left).coerceAtLeast(0) + plans
    val title = reinventedWhenWords(time)
    return when {
        count == 0 -> "Nothing here yet · $title"
        state.countMore -> "$count+ here · $title"
        else -> "$count here · $title"
    }
}

/**
 * The part of the map not under the top line or the sheet, read once the map rests and whenever the sheet settles at
 * another rest; the following list is asked for it ([ReinventedFollowViewModel.moved]).
 */
@Stable
internal class ReinventedFollowArea(
    private val camera: CameraPositionState,
    private val model: ReinventedFollowViewModel,
) {
    var on: Boolean = false

    /**
     * How far a pin's picture reaches from its spot, in pixels: a pin stands on its spot (its bottom middle), 46 dp tall
     * and wide. The list counts every pin whose picture shows (founder, 2026-11-30: a pin plainly on the map while the list
     * said nothing was there, its spot just under the sheet's edge).
     */
    var pinPx: Float = 0f
    private var left = 0f
    private var top = 0f
    private var right = 0f
    private var bottom = 0f

    /** The whole list has nothing near: opened before the first area was read, the list needs what half would show (2026-12-22). */
    var needed: Boolean = false

    /** Everything within reach is on the open sheet: only a part of the map without this place, their own, takes over from it. */
    var wholeAround: ReinventedPoint? = null

    /** Where the map stood when its part was last asked for. */
    private var readAt: CameraPosition? = null

    /** The sheet is at full, over all of the map: the part known is the one it leaves at half. */
    private var covered = false

    /** The map has come to rest where it opens: the far view it may start from is never read. */
    private var opened = false

    /** The sheet or the panel settled: the uncovered part of the map, in its pixels; with [covered], what half would leave. */
    fun uncovered(
        left: Float,
        top: Float,
        right: Float,
        bottom: Float,
        covered: Boolean = false,
    ) {
        this.left = left
        this.top = top
        this.right = right
        this.bottom = bottom
        this.covered = covered
        read()
    }

    /** The part of the map not under the top line or the sheet (pixels: left, top, right, bottom); null before it is known. */
    val openPart: android.graphics.RectF?
        get() = if (mapShows && !covered) android.graphics.RectF(left, top, right, bottom) else null

    /** Enough of the map is uncovered to follow it. */
    private val mapShows: Boolean get() = bottom - top >= MIN_OPEN_PX && right - left >= MIN_OPEN_PX && (!covered || behind)

    /**
     * The sheet at full leaves no map to follow, and the list keeps the last area (a place searched, 2026-11-29). It takes what
     * half would show when none was read yet and it is [needed], and where a throw or a flight that went on under it landed.
     */
    private val behind: Boolean
        get() = if (model.followed) readAt.let { it != null && it != camera.position } else needed

    private val rests: Boolean get() = opened && !camera.isMoving

    /** The map came to rest where it opens, or somewhere else since. */
    fun rested() {
        opened = true
        read()
    }

    /**
     * The map has stood still for a while and nothing was read: it is at rest, whatever a glide that never ended or tiles that
     * never drew say. Without this the list kept its placeholders until the app was opened again.
     */
    fun restedAnyway() {
        opened = true
        read(anyway = true)
    }

    /** Following began, or the map or the sheet rested: ask for what the map shows uncovered. */
    fun read(anyway: Boolean = false) {
        if ((!rests && !anyway) || !mapShows) return
        if (!on && !(covered && wholeAround != null)) return
        // Every pin whose picture shows: down by a pin's height (its spot may sit under the sheet's edge), half a pin to
        // each side.
        val half = pinPx / 2
        val area = camera.boxIn(left - half, top, right + half, bottom + pinPx) ?: return
        if (!on && wholeAround?.let(area::holds) != false) return
        readAt = camera.position
        model.moved(area, anyway = !on)
    }
}

@Composable
internal fun rememberFollowArea(
    camera: CameraPositionState,
    model: ReinventedFollowViewModel,
    on: Boolean,
    needed: Boolean,
    wholeAround: ReinventedPoint?,
): ReinventedFollowArea {
    val area = remember(camera, model) { ReinventedFollowArea(camera, model) }
    val pinPx = with(LocalDensity.current) { PIN_REACH.toPx() }
    SideEffect {
        area.on = on
        area.needed = needed
        area.wholeAround = wholeAround
        area.pinPx = pinPx
    }
    LaunchedEffect(on, needed) { if (on) area.read() }
    LaunchedEffect(on) {
        while (on && !model.followed) {
            val stood = camera.position
            delay(STANDS_STILL_MS)
            if (!model.followed && camera.position == stood) area.restedAnyway()
        }
    }
    return area
}

/**
 * The map's area inside a part of the screen (its four corners, so a turned map is held whole); null when unknown.
 * Across the date line the box is the side holding the area's middle (as the web's), never the whole width of the world.
 */
internal fun CameraPositionState.boxIn(
    left: Float,
    top: Float,
    right: Float,
    bottom: Float,
): ReinventedBox? {
    val projection = projection ?: return null
    if (bottom <= top || right <= left) return null
    val corners =
        listOf(left to top, right to top, left to bottom, right to bottom).map { (x, y) ->
            projection.fromScreenLocation(Point(x.roundToInt(), y.roundToInt()))
        }
    val middle = projection.fromScreenLocation(Point(((left + right) / 2f).roundToInt(), ((top + bottom) / 2f).roundToInt())).longitude
    // Each corner's longitude as a step east or west of the middle, so a corner past the date line stays on its own side.
    val steps = corners.map { wrapLongitude(it.longitude - middle) }
    val south = corners.minOf { it.latitude }.coerceIn(-MAX_LAT, MAX_LAT)
    val north = corners.maxOf { it.latitude }.coerceIn(-MAX_LAT, MAX_LAT)
    val west = (middle + steps.min()).coerceIn(-MAX_LNG, MAX_LNG)
    val east = (middle + steps.max()).coerceIn(-MAX_LNG, MAX_LNG)
    if (south >= north || west >= east) return null
    return ReinventedBox(south = south, west = west, north = north, east = east)
}

/** A longitude difference brought into -180..180. */
private fun wrapLongitude(degrees: Double): Double = ((degrees + MAX_LNG) % FULL_TURN + FULL_TURN) % FULL_TURN - MAX_LNG

/** A map that has stood still this long is at rest. */
private const val STANDS_STILL_MS = 4_000L

/** Less of the map than this in view (pixels) is none: the sheet at full. */
private const val MIN_OPEN_PX = 80f

private const val MAX_LAT = 90.0
private const val MAX_LNG = 180.0
private const val FULL_TURN = 360.0

/** The pin a Moment of the list is drawn in: its ring, or its kept mark. */
internal fun ReinventedMapState.pinForMoment(momentId: String): ReinventedMapItem? =
    items.firstOrNull {
        (it is ReinventedMapItem.Kept && it.kept.moment.id == momentId) ||
            (it is ReinventedMapItem.Ring && it.ring.moments.any { brief -> brief.id == momentId })
    }

/** The rows of the list a pin stands for: a ring's Moments, a post, a kept Moment. A plan's ticket is never a row. */
internal val ReinventedMapItem.rows: Set<String>
    get() =
        when (this) {
            is ReinventedMapItem.Ring -> ring.moments.mapTo(mutableSetOf()) { momentRowKey(it.id) }
            is ReinventedMapItem.Mark -> setOf(postRowKey(mark.post.id))
            is ReinventedMapItem.Kept -> setOf(momentRowKey(kept.moment.id))
            is ReinventedMapItem.Ticket -> emptySet()
        }

/** The mark a post of the list is drawn as. */
internal fun ReinventedMapState.pinForPost(postId: String): ReinventedMapItem? =
    items.firstOrNull { it is ReinventedMapItem.Mark && it.mark.post.id == postId }

/** In the sheet's header after a read failed or was slow: "Couldn't refresh · Try again"; a tap asks again. */
@Composable
internal fun ReinventedFollowRetry(onRetry: () -> Unit) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onRetry)
                .testTag("reinventedPulse.follow.retry"),
    ) {
        Text("Couldn't refresh · Try again", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
    }
}
