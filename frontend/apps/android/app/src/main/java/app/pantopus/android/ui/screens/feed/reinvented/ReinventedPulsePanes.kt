package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.moments.map.stillWaiting
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.profile.ProfilePostCards
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import timber.log.Timber

/*
 * The new Pulse's list as the screen draws it: what the map shows (PHASE-6 B) at peek and half, everything within reach
 * once the sheet is open, and what their taps, a pull and a pin on the map do to them.
 */

/** The place in each of Around me's two lists, which of them an open sheet draws, and the pin whose row the small one is to show. */
internal class ReinventedPlaces(
    /** What the map shows (PHASE-6 B). */
    val small: LazyListState,
    /** Everything within reach. */
    val whole: LazyListState,
    val pin: MutableState<ReinventedMapItem?>,
    val opening: ReinventedOpening,
) {
    fun toTop() {
        small.requestScrollToItem(0)
        whole.requestScrollToItem(0)
    }
}

/** What the lists read and where their taps go. */
internal class ReinventedPane(
    val follow: ReinventedFollowViewModel,
    val viewModel: ReinventedPulseViewModel,
    val mapModel: ReinventedMapViewModel,
    val watch: ReinventedWatch,
    val actions: ReinventedPulseActions,
    /** Without a place (2026-11-29): the row "2 from your people, without a place ›" opens them. */
    val filters: ReinventedFiltersViewModel,
    /** ✕ on the place searched (2026-11-29), and "Back to where I am" (2026-12-04): the map flies to the person's place. */
    val onClearPlace: () -> Unit,
    /** Empty-state "Post here" opens the same Moment/Post chooser as +. */
    val onCreate: () -> Unit,
    /** The open list steps down to show the map. */
    val onToMiddle: () -> Unit,
)

/** The lists' places, each kept on its own (PHASE-6 B); a second tap on the tab brings both to their top, then [onTop]. */
@Composable
internal fun rememberReinventedPlaces(
    scrollToTop: Flow<Unit>?,
    /** The sheet is open as Pulse is made: the size kept. */
    startsOpen: Boolean,
    atlas: Boolean,
    onTop: () -> Unit,
): ReinventedPlaces {
    val small = rememberLazyListState()
    val whole = rememberLazyListState()
    val pin = remember { mutableStateOf<ReinventedMapItem?>(null) }
    val opening =
        rememberSaveable(saver = ReinventedOpening.Saver) {
            ReinventedOpening(if (startsOpen) ReinventedDrawn.Unjudged else ReinventedDrawn.Part)
        }
    val places = remember(small, whole, pin, opening) { ReinventedPlaces(small, whole, pin, opening) }
    LaunchedEffect(atlas) { if (atlas) opening.left() }
    val top by rememberUpdatedState(onTop)
    LaunchedEffect(scrollToTop) {
        scrollToTop?.collect {
            places.toTop()
            top()
        }
    }
    return places
}

/** One of the two lists: its rows, its place, and what its taps and a pull do. */
private class ReinventedShownList(
    val state: ReinventedPulseState,
    val cards: List<PulsePostCardContent>,
    val place: LazyListState,
    val actions: ReinventedListActions,
    val top: (@Composable () -> Unit)?,
    val onPull: () -> Unit,
    /** The last area's rows, while the map's new one is read. */
    val dimmed: Boolean = false,
)

/**
 * The list, Alive right now first, pulled down to read again: what is on the map now while it follows the map, else
 * everything within reach. One list draws both ([rememberWholeListDrawn] says which as the sheet opens), so a row both
 * hold stays on screen as it is when one takes the other's place. [open]: the sheet is up, or a panel put away; with
 * [keepsArea] the list then goes on listing the part of the map it last read.
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
@Suppress("LongParameterList") // The models, the lists' places, and which of the two shows.
internal fun ReinventedListPane(
    pane: ReinventedPane,
    places: ReinventedPlaces,
    nowMs: Long,
    open: Boolean,
    keepsArea: Boolean,
    /** The key of the person's own new row, while it stands out. */
    standsOut: String?,
    modifier: Modifier = Modifier,
) {
    val state by pane.viewModel.state.collectAsStateWithLifecycle()
    val around = state.reach == ReinventedPulseViewModel.AROUND
    val question = ReinventedQuestion("${state.miles} ${state.chip} ${state.filters}", "${state.here} ${state.needsPlace}")
    val lists = twoLists(pane, places, question).takeIf { around }
    val whole = rememberWholeListDrawn(open && !keepsArea, lists, places.opening) || !around
    val shown = if (whole) wholeList(pane, places) else smallList(pane, places, dims = !open)
    // Under a sheet that has just opened the small list is still laid out as at half, until it is known which one stays.
    val stays = whole || keepsArea || places.opening.kept != null || !shown.state.answered
    if (!whole) ShowPinsRow(pane, places)
    DisposableEffect(pane.follow, places) {
        pane.follow.standing = { places.small.firstRow()?.row }
        onDispose { pane.follow.standing = { null } }
    }
    val pull = rememberPullRefreshState(refreshing = shown.state.refreshing, onRefresh = shown.onPull)
    val dim by animateFloatAsState(if (shown.dimmed) DIMMED else 1f, label = "follow")
    Column(modifier) {
        if (around && open && keepsArea) OwnPlaceChip(pane)
        Box(Modifier.weight(1f).clipToBounds().pullRefresh(pull)) {
            ReinventedPulseList(
                shown.state.copy(standsOut = standsOut),
                shown.cards,
                nowMs,
                shown.place,
                shown.actions,
                modifier = Modifier.alpha(dim).testTag(if (whole) "reinventedPulse.list" else "reinventedPulse.follow"),
                top = shown.top,
                below = reinventedBelow(open = open && stays),
            )
            PullRefreshIndicator(shown.state.refreshing, pull, Modifier.align(Alignment.TopCenter))
        }
    }
}

/**
 * "Back to where I am" (2026-12-04) stays over the open list: the map is covered and no place is searched, so the list is
 * here only because the map was left away from the person's own place.
 */
@Composable
private fun OwnPlaceChip(pane: ReinventedPane) {
    val searched by pane.follow.searched.collectAsStateWithLifecycle()
    if (searched == null) ReinventedOwnPlaceChip(pane.onClearPlace)
}

/** Alive right now over the rows; none of it in Explore (it is local), and none while nothing is. */
@Composable
private fun aliveNow(pane: ReinventedPane): (@Composable () -> Unit)? {
    val strip by pane.viewModel.strip.collectAsStateWithLifecycle()
    val state by pane.viewModel.state.collectAsStateWithLifecycle()
    val scheduled by pane.viewModel.scheduled.collectAsStateWithLifecycle()
    val waiting = scheduled.stillWaiting()
    val alive = strip?.takeIf { (!it.isEmpty || waiting.isNotEmpty()) && state.reach != ReinventedPulseViewModel.EXPLORE } ?: return null
    val taps = ReinventedStripActions(pane.watch::moment, pane.actions.onOpenPlan, pane.watch::ring, pane.viewModel::deleteScheduled)
    return { ReinventedAliveStrip(alive, waiting, taps) }
}

/** Around me's two lists, for the one to take the other's place as the sheet opens. */
@Composable
private fun twoLists(
    pane: ReinventedPane,
    places: ReinventedPlaces,
    question: ReinventedQuestion,
): ReinventedTwoLists {
    val single = reinventedSingleRows()
    val part by pane.follow.state.collectAsStateWithLifecycle()
    return ReinventedTwoLists(
        small = places.small,
        question = question,
        smallEmpty = part.list.answered && !part.stale && part.list.nothingNear,
        settles = { pane.mapLands(pane.follow.settled) },
        holdsNear = pane.viewModel::holdsNear,
        smallHolds = { pane.smallHolds() },
        gets = { pane.getsRows() },
        fromTop = { pane.follow.arriving || pane.leadsUnseen() },
        find = { row, pages -> pane.viewModel.find(row, pages, since = pane.follow.readAt) },
        smallEnds = { pane.follow.state.value.list.cursor == null },
        stand = { rows -> places.whole.standAt(rows, pane.viewModel.state.value, pane.viewModel.cards.cards.value, single) },
    )
}

/** A throw or a flight goes on under the open list: waits until the map has landed and its rows are as [far] as needed. */
private suspend fun ReinventedPane.mapLands(far: StateFlow<Boolean>) {
    withTimeoutOrNull(MAP_COMES_MS) {
        mapModel.flight.first { it == null }
        far.first { it }
    }
}

/**
 * What the map shows has rows of its own. Opened in the first second its answer is still to come: it is waited for, though not
 * for long (a map may never say what it shows), nor when everything within reach couldn't be read, which then says so.
 */
private suspend fun ReinventedPane.smallHolds(): Boolean {
    if (viewModel.state.value.load !is ReinventedPulseState.Load.Failed) {
        mapLands(follow.idle)
        withTimeoutOrNull(MAP_COMES_MS) { follow.state.first { it.list.answered } }
    }
    return !follow.state.value.list.nothingNear
}

/** Neither list has anything: waits for the first rows (the map lands somewhere, something is posted); whether they are near. */
private suspend fun ReinventedPane.getsRows(): Boolean =
    combine(viewModel.state, follow.state) { whole, small ->
        when {
            whole.answered && !whole.nothingNear -> true
            !small.list.nothingNear -> false
            else -> null
        }
    }.filterNotNull().first()

/** Their own new post leads everything within reach, and what the map shows hasn't come with it yet. */
private fun ReinventedPane.leadsUnseen(): Boolean {
    val own = viewModel.own.first(circle = false) ?: return false
    val holds = { list: ReinventedPulseState -> list.items.any { it.id == own } }
    return holds(viewModel.state.value) && !holds(follow.state.value.list)
}

/** What is on the map now (PHASE-6 B). */
@Composable
private fun smallList(
    pane: ReinventedPane,
    places: ReinventedPlaces,
    dims: Boolean,
): ReinventedShownList {
    val searched by pane.follow.searched.collectAsStateWithLifecycle()
    val follow by pane.follow.state.collectAsStateWithLifecycle()
    val cards by pane.follow.cards.cards.collectAsStateWithLifecycle()
    val map by pane.mapModel.state.collectAsStateWithLifecycle()
    return ReinventedShownList(
        // The plans' tickets on the part of the map the list follows: its empty note names them (the list holds none).
        state = follow.list.copy(plansHere = reinventedPlansIn(map.items, follow.box)),
        cards = cards,
        place = places.small,
        actions =
            paneActions(pane, pane.follow.cards, onRefresh = { pane.follow.refresh() }, onLoadMore = pane.follow::loadMore).copy(
                onZoomOut = {
                    pane.mapModel.zoomOut()
                    pane.onToMiddle()
                },
            ),
        top = followTop(searched, pane.onClearPlace, aliveNow(pane)),
        dimmed = dims && follow.stale,
        onPull = {
            pane.viewModel.own.forget()
            pane.follow.refresh(fromTop = true)
            pane.mapModel.refresh()
            pane.viewModel.readStrip()
            // The reach's own list failed at open and nothing else asks it again from here.
            if (pane.viewModel.state.value.items.isEmpty()) pane.viewModel.refresh()
        },
    )
}

/** Everything within reach. */
@Composable
private fun wholeList(
    pane: ReinventedPane,
    places: ReinventedPlaces,
): ReinventedShownList {
    val viewModel = pane.viewModel
    val state by viewModel.state.collectAsStateWithLifecycle()
    val cards by viewModel.cards.cards.collectAsStateWithLifecycle()
    return ReinventedShownList(
        state = state,
        cards = cards,
        place = places.whole,
        actions =
            paneActions(pane, viewModel.cards, onRefresh = { viewModel.refresh() }, onLoadMore = viewModel::loadMore).copy(
                onExplore = { viewModel.pickReach(ReinventedPulseViewModel.EXPLORE, state.miles) },
                onKeepExploring = viewModel::keepExploring,
                onOpenRun = pane.watch::run,
            ),
        top = aliveNow(pane),
        onPull = {
            viewModel.refresh(pulled = true)
            pane.mapModel.refresh()
            viewModel.readStrip()
        },
    )
}

/** What a row does in both lists. Where a tap takes the map somewhere, an open list steps down to show it. */
@Composable
private fun paneActions(
    pane: ReinventedPane,
    cards: ProfilePostCards,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
): ReinventedListActions {
    val mapModel = pane.mapModel
    val map by mapModel.state.collectAsStateWithLifecycle()
    val nextTime = nextWiderTime(map.time)
    return ReinventedListActions(
        cards = reinventedCardActions(cards) { id -> pane.open(mapModel.state.value.pinForPost(id)) { pane.actions.onOpenPost(id) } },
        onOpenMoment = { moment -> pane.open(mapModel.state.value.pinForMoment(moment.id)) { pane.watch.moment(moment) } },
        onRefresh = onRefresh,
        onLoadMore = onLoadMore,
        onShowCircle = { pane.viewModel.pickReach(ReinventedPulseViewModel.CLOSE, pane.viewModel.state.value.miles) },
        onShowOnMap = { point ->
            mapModel.flyTo(point)
            pane.onToMiddle()
        },
        onNearMe = { point ->
            mapModel.nearMe(point)
            pane.onToMiddle()
        },
        viewer = pane.viewModel.viewer,
        onOpenNoPlace = rememberOpenNoPlace(pane.filters),
        onOpenAuthor = pane.actions.onOpenAuthor,
        widenTimeLabel = nextTime?.second,
        onWidenTime =
            nextTime?.let { (key, _) ->
                {
                    mapModel.firstLook.moved()
                    mapModel.pickTime(key)
                }
            },
        onCreate = pane.onCreate,
    )
}

/** One tap on a row opens it (2026-12-21); its pin lights, and the map stays where it is. */
private fun ReinventedPane.open(
    pin: ReinventedMapItem?,
    row: () -> Unit,
) {
    pin?.let { mapModel.focus(it, glide = false) }
    row()
}

/**
 * A pin tapped on the map brings its row to the list's top: at once where the list holds it, and again when the area the
 * map glides to has been read, reading up to [MORE_PAGES] more pages for it. A row that isn't there leaves the list as
 * it is, with the pin lit; a finger on the list ends it.
 */
@Composable
private fun ShowPinsRow(
    pane: ReinventedPane,
    places: ReinventedPlaces,
) {
    val single = reinventedSingleRows()
    val follow = pane.follow
    val raise = LocalReinventedSheetRaise.current
    LaunchedEffect(places.pin.value) {
        val pin = places.pin.value ?: return@LaunchedEffect
        val show =
            suspend {
                val list = follow.state.value.list
                val index = pin.rows.firstNotNullOfOrNull { list.indexOf(it, follow.cards.cards.value, single) }
                // The rows it was counted in are laid out first.
                withFrameNanos { }
                index?.let { places.small.glideTo(it) }
                index != null
            }
        try {
            var seen = follow.state.value.list.answer
            var shown = show()
            do {
                // Each answer for where the map has come to may move the row, or bring it.
                val next = withTimeoutOrNull(MAP_RESTS_MS) { follow.state.first { it.list.answer != seen } }
                val left = raise?.touched == true
                if (next != null && !left) {
                    seen = next.list.answer
                    shown = show()
                }
                val settling = next != null || pane.mapModel.flight.value != null || follow.busy
            } while (settling && !left)
            if (!shown && raise?.touched != true && follow.find(pin.rows, MORE_PAGES)) show()
        } finally {
            // Also when the list left the screen meanwhile (the sheet opened): back at half, it stays where it was.
            if (places.pin.value === pin) places.pin.value = null
        }
    }
}

/** Scrolls to the item at [index]; stopped on the way (another answer laid the rows out again), it just ends there. */
private suspend fun LazyListState.glideTo(index: Int) {
    try {
        animateScrollToItem(index)
    } catch (stopped: CancellationException) {
        // Ours was the effect that ended: that goes on up.
        currentCoroutineContext().ensureActive()
        Timber.d(stopped, "A pin's row stopped on its way")
    }
}

/** The following list's top: the place searched (2026-11-29) over Alive right now. */
private fun followTop(
    searched: ReinventedSearchedPlace?,
    onClearPlace: () -> Unit,
    strip: (@Composable () -> Unit)?,
): (@Composable () -> Unit)? {
    if (searched == null) return strip
    return {
        Column {
            ReinventedPlaceRow(searched, onClearPlace)
            strip?.invoke()
        }
    }
}

/** Without a place (CONTRACT 11b; 2026-11-29): the row at Around me's end opens them for the rest of the visit; null once open. */
@Composable
private fun rememberOpenNoPlace(filtersModel: ReinventedFiltersViewModel): (() -> Unit)? {
    val noPlace by filtersModel.noPlace.collectAsStateWithLifecycle()
    return { filtersModel.noPlace(true) }.takeIf { !noPlace }
}

private fun nextWiderTime(current: String): Pair<String, String>? =
    when (current) {
        "live", "today" -> "week" to "This week"
        "week" -> "all" to "All time"
        else -> null
    }

/** The rows while they are the last area's. */
private const val DIMMED = 0.6f

/** The first answer for what the map shows is waited for this long, the phone's place included (the map gives that 3 seconds). */
private const val MAP_COMES_MS = 5_000L

/** No new answer for this long, with the map at rest and nothing on its way: what the map shows is listed. */
private const val MAP_RESTS_MS = 600L
