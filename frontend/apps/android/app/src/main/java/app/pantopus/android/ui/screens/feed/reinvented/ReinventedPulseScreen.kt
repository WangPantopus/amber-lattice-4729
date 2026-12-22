@file:Suppress("MagicNumber")
@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.material3.FloatingActionButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.api.models.reinvented.shownConvergence
import app.pantopus.android.data.api.models.reinvented.shownPinboard
import app.pantopus.android.data.api.models.reinvented.shownRetake
import app.pantopus.android.data.living.LivingAskCitationDto
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedFilterQuery
import app.pantopus.android.ui.screens.feed.living.LivingAtlasSearch
import app.pantopus.android.ui.screens.feed.pulse.PulseAuthorLink
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentConvergenceListSheet
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentConvergenceState
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentMailItHost
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentPinboardListSheet
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentPinboardState
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentRetakeListSheet
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentRetakeState
import app.pantopus.android.ui.screens.feed.reinvented.after.TogetherStudio
import app.pantopus.android.ui.screens.feed.reinvented.after.TogetherStudioOpener
import app.pantopus.android.ui.screens.feed.reinvented.window.ReinventedPostWindowHost
import app.pantopus.android.ui.screens.feed.reinvented.window.WindowPostActions
import app.pantopus.android.ui.screens.feed.reinvented.window.rememberWindowed
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.LatLng
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive

/**
 * The three rests of the list over the map (PHASE-1 §2 piece 2; on a phone the sheet's rests since PHASE-6 A3). On a
 * wide window: both side by side, the list alone, the map alone.
 */
enum class ReinventedHeight {
    /** The sheet at half, the map above it: how Pulse opens. */
    Middle,

    /** The sheet full, up to under the top line, for reading. */
    List,

    /** The sheet at peek (its header only): the map. */
    Map,
}

/** Where the new Pulse's taps go. */
data class ReinventedPulseActions(
    val onOpenMenu: () -> Unit,
    val onOpenPost: (String) -> Unit,
    /** The viewer, once a Moment or a ring is queued in it. */
    val onWatch: () -> Unit,
    /** + then Moment: the Studio, as the Moments tab's + opens it. */
    val onCompose: () -> Unit,
    /** + then Post: today's Pulse composer, as it opens from elsewhere in the app. */
    val onWritePost: () -> Unit,
    /** A plan's own screen in Plans. */
    val onOpenPlan: (String) -> Unit,
    /** "Repost with your words": the composer with the post quoted; null leaves it out. */
    val onQuotePost: ((String) -> Unit)? = null,
    /** A face or a name in the list: the author's profile (a business's page). Null leaves them plain. */
    val onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
    /** PHASE-6 O: where a post's or a Moment's floating window sends what leaves the Pulse; null: those taps do nothing. */
    val postLinks: app.pantopus.android.ui.screens.feed.reinvented.window.ReinventedPostLinks? = null,
    /**
     * Nav simplification (BRIEF section 9, N3): rows the + chooser adds below Moment and Post (Start a Plan, Find help
     * or quotes, the owner line); null: the chooser as it was.
     */
    val createMore: ReinventedCreateMore? = null,
)

/**
 * "Pulse, reinvented" phase 1 (PHASE-1 §2 pieces 2 to 5; board B1): Pulse as it opens while `pulse_reinvented` is on.
 * The top row (the side menu, the scope pill with the town's name, the chat button), the List | Map switch, the chips
 * the place has, and the list resting over the live map at three heights: the middle (the map across the top third,
 * the list below: how it opens), List (full screen) and Map (full screen). Pull the handle up or down, or tap the
 * switch. Built beside today's feed (`FeedScreen`), which shows whenever the switch is off.
 */
@Composable
fun ReinventedPulseScreen(
    actions: ReinventedPulseActions,
    scrollToTop: Flow<Unit>? = null,
    viewModel: ReinventedPulseViewModel = hiltViewModel(),
    mapModel: ReinventedMapViewModel = hiltViewModel(),
    atlasModel: ReinventedAtlasViewModel = hiltViewModel(),
    filtersModel: ReinventedFiltersViewModel = hiltViewModel(),
    followModel: ReinventedFollowViewModel = hiltViewModel(),
) {
    val windowActions = rememberWindowed(rememberViewerReturn(actions, mapModel))
    // PHASE-5 B: the filters kept for this person, carried by the list's and the map's first reads.
    ReadsFiltered(filtersModel, viewModel, mapModel, followModel)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val cards by viewModel.cards.cards.collectAsStateWithLifecycle()
    ReadsInOrder(viewModel, mapModel, state)
    var height by rememberSaveable { mutableStateOf(ReinventedHeight.Middle) }
    BackHandler(enabled = height != ReinventedHeight.Middle) { height = ReinventedHeight.Middle }
    val listState = rememberLazyListState()
    // PHASE-6 B: the list that follows the map keeps its own place; a pin tapped brings its row to the top.
    val followListState = rememberLazyListState()
    val pinPicked = remember { mutableStateOf(false) }
    LaunchedEffect(scrollToTop) {
        scrollToTop?.collect {
            listState.scrollToItem(0)
            height = ReinventedHeight.Middle
        }
    }
    val nowMs = rememberMinuteClock()
    val watch = remember(viewModel, windowActions) { ReinventedWatch(viewModel, windowActions.onWatch, windowActions.onOpenAuthor) }
    var atlas by rememberSaveable { mutableStateOf(false) }
    val atlasState by atlasModel.state.collectAsStateWithLifecycle()
    val atlasHook = rememberAtlasHook(atlas, atlasState, atlasModel) { atlas = it }
    // A place searched (2026-11-29), or the map left away from the person's own place (2026-12-04): the full list keeps
    // listing that part of the map.
    val keepsArea = rememberSearchedPlace(followModel, state.reach) != null || rememberAwayFromOwnPlace(mapModel, followModel)
    // + asks first (the founder, 2026-11-29): a Moment, which disappears, or a Post, which stays. Shared by + and the empty state.
    var choosing by rememberSaveable { mutableStateOf(false) }
    val onAdd = { choosing = true }
    val list: @Composable (Modifier, Boolean) -> Unit = ReinventedPulseScreenList@{ modifier, following ->
        if (atlas) {
            ReinventedAtlasList(atlasState, atlasModel::openMoment, atlasModel::loadMore, atlasModel::retry, modifier) {
                LivingAtlasSearch(onOpenOwn = atlasModel::openMoment, onOpenMoment = watch::moment, onOpenPost = windowActions.onOpenPost)
            }
            return@ReinventedPulseScreenList
        }
        // At full the reach's whole list, unless the list keeps the part of the map it last read.
        if ((following || keepsArea) && state.reach == ReinventedPulseViewModel.AROUND) {
            val clear = { followModel.clearPlace(home = true) }
            val pane = FollowPane(followModel, viewModel, mapModel, watch, windowActions, filtersModel, clear, onAdd)
            ReinventedFollowPane(pane, nowMs, followListState, following, pinPicked, modifier)
            return@ReinventedPulseScreenList
        }
        ReinventedListPane(
            pane = ReinventedPane(state, cards, nowMs, listState, rememberOpenNoPlace(filtersModel), onCreate = onAdd),
            viewModel = viewModel,
            mapModel = mapModel,
            watch = watch,
            actions = windowActions,
            onToMiddle = { if (height == ReinventedHeight.List) height = ReinventedHeight.Middle },
            modifier = modifier,
        )
    }
    ReinventedCreateHost(choosing, windowActions) { choosing = false }
    ReinventedPulseLayout(
        height = height,
        onHeight = { height = it },
        state = state,
        filtersModel = filtersModel,
        followModel = followModel,
        onPinPicked = { pinPicked.value = true },
        actions = windowActions,
        onPickReach = viewModel::pickReach,
        onPickCircle = viewModel::pickCircle,
        mapModel = mapModel,
        onOpenMoment = watch::moment,
        onOpenRing = watch::ring,
        onOpenGroup = watch::group,
        atlas = atlasHook,
        onAdd = onAdd,
        list = list,
    )
    ReinventedCardSheets(viewModel.cards, cards, windowActions.onQuotePost)
    FollowCardSheets(followModel, windowActions.onQuotePost)
    ReinventedAtlasItem(atlasState, atlasModel::close, atlasModel::askDelete, atlasModel::keep, atlasModel::deleteForGood)
    ReinventedListSheets(watch)
    watch.KeptCard()
    MomentMailItHost(viewModel.viewer)
    TogetherStudioOpener(windowActions.onCompose)
    ReinventedPostingToastOverlay(viewModel, mapModel) {
        if (atlas) atlas = false
        if (height == ReinventedHeight.List) height = ReinventedHeight.Middle
    }
}

/** + chooser shared between the floating + button and the empty state's "Post here" action. */
@Composable
private fun ReinventedCreateHost(
    choosing: Boolean,
    actions: ReinventedPulseActions,
    onDismiss: () -> Unit,
) {
    if (!choosing) return
    ReinventedCreateChooser(more = actions.createMore, onDismissed = onDismiss) { kind ->
        onDismiss()
        when (kind) {
            ReinventedCreateKind.Moment -> {
                TogetherStudio.reset()
                actions.onCompose()
            }
            ReinventedCreateKind.Post -> actions.onWritePost()
            null -> Unit
        }
    }
}

/** Phase 3 (CONTRACT 8e): the Retake opened from the list and the Studio it asks for, tonight's sky, and a pinboard. */
@Composable
private fun ReinventedListSheets(watch: ReinventedWatch) {
    MomentRetakeListSheet()
    MomentConvergenceListSheet()
    MomentPinboardListSheet(onOpenPiece = watch::piece)
}

/** Without a place (CONTRACT 11b; 2026-11-29): the row at Around me's end opens them for the rest of the visit; null once open. */
@Composable
private fun rememberOpenNoPlace(filtersModel: ReinventedFiltersViewModel): (() -> Unit)? {
    val noPlace by filtersModel.noPlace.collectAsStateWithLifecycle()
    return { filtersModel.noPlace(true) }.takeIf { !noPlace }
}

/** The following list's posts have their own cards (PHASE-6 B): their menus, Repost sheets and toast. */
@Composable
private fun FollowCardSheets(
    followModel: ReinventedFollowViewModel,
    onQuotePost: ((String) -> Unit)?,
) {
    val cards by followModel.cards.cards.collectAsStateWithLifecycle()
    val toast by followModel.toast.collectAsStateWithLifecycle()
    ReinventedCardSheets(followModel.cards, cards, onQuotePost)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        ReinventedToast(toast, onDismiss = followModel::dismissToast)
    }
}

/**
 * The reads in their order: the list's first page when the tab first opens (it stays while the person visits other
 * tabs), and only once it has arrived the map's marks and Alive right now. Also the timing line today's Pulse writes
 * ("pulse"), so the two open times can be laid side by side.
 */
@Composable
private fun ReadsInOrder(
    viewModel: ReinventedPulseViewModel,
    mapModel: ReinventedMapViewModel,
    state: ReinventedPulseState,
) {
    val firstPage by viewModel.firstPage.collectAsStateWithLifecycle()
    app.pantopus.android.core.perf.ReportContentShown(
        "pulse",
        state.load == ReinventedPulseState.Load.Loaded || state.load == ReinventedPulseState.Load.NeedsPlace,
    )
    LaunchedEffect(Unit) { if (state.items.isEmpty()) viewModel.refresh() }
    LaunchedEffect(firstPage) {
        if (firstPage) {
            mapModel.allow()
            viewModel.readStrip()
        }
    }
}

/**
 * The filters into the reads (PHASE-5 B): the kept time is the map's before anything is read, and each change of the
 * filters or the time sends the list and the map their CONTRACT 10a fields (none while nothing is on).
 */
@Composable
private fun ReadsFiltered(
    filtersModel: ReinventedFiltersViewModel,
    viewModel: ReinventedPulseViewModel,
    mapModel: ReinventedMapViewModel,
    followModel: ReinventedFollowViewModel,
) {
    // The kept time goes to the map once ([ReinventedMapViewModel.takeKept]); until the map has it, the list's first read
    // already carries it. A time the person picked in this visit, or one the first look widened for this visit only (not
    // kept), stays when Pulse comes back from a post or another tab.
    val kept = filtersModel.keptTime
    var taken by remember(kept) { mutableStateOf(!mapModel.state.value.persistTime || mapModel.tookKept(kept)) }
    LaunchedEffect(kept) { kept?.let(mapModel::takeKept) }
    val mapState by mapModel.state.collectAsStateWithLifecycle()
    val mapTime = mapState.time
    LaunchedEffect(mapTime) { if (mapTime == kept) taken = true }
    val time = if (taken || kept == null) mapTime else kept
    val filters by filtersModel.filters.collectAsStateWithLifecycle()
    val noPlace by filtersModel.noPlace.collectAsStateWithLifecycle()
    val filtered = filters.query(time, filtersModel.since, list = true)
    // Without a place (PHASE-6 B, CONTRACT 11b), opened from the list's row, rides with the list's filters only.
    val listQuery = if (noPlace) (filtered ?: ReinventedFilterQuery()).copy(noPlace = true) else filtered
    val mapQuery = filters.query(time, filtersModel.since, list = false)
    // The filters' kinds go as `kinds`: the list's chip stays All.
    val chip = ReinventedPulseViewModel.ALL
    LaunchedEffect(listQuery, chip) {
        viewModel.filter(listQuery, chip, filters.kinds)
        followModel.filter(listQuery, chip, filters.kinds)
    }
    LaunchedEffect(mapQuery) { mapModel.filter(mapQuery) }
    LaunchedEffect(time, mapState.persistTime) { if (mapState.persistTime) filtersModel.keep(time) }
}

/** My Atlas's hook: entering it reads its first page and the kept Moments in the box the map already shows. */
@Composable
private fun rememberAtlasHook(
    on: Boolean,
    state: ReinventedAtlasState,
    model: ReinventedAtlasViewModel,
    onToggle: (Boolean) -> Unit,
): ReinventedAtlasHook {
    var lastBox by remember { mutableStateOf<ReinventedBox?>(null) }
    // My Atlas brought back with the screen (the app was put away and its process ended): its first page is read, as on a tap.
    LaunchedEffect(on) { if (on) model.open() }
    val pins = remember(state.onMap) { state.onMap.mapNotNull { it.asKeptPin() } }
    return ReinventedAtlasHook(
        on = on,
        pins = pins,
        onToggle = { now ->
            onToggle(now)
            if (now) {
                model.open()
                lastBox?.let(model::moved)
            }
        },
        onMoved = { box ->
            lastBox = box
            if (on) model.moved(box)
        },
        onOpen = model::openMoment,
    )
}

/** The time now, a minute at a time, for each Moment's time left. */
@Composable
private fun rememberMinuteClock(): Long {
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(MINUTE_MS)
            nowMs = System.currentTimeMillis()
        }
    }
    return nowMs
}

/** Refresh once on return from the full-screen viewer. The floating window handles its own close. */
@Composable
private fun rememberViewerReturn(
    actions: ReinventedPulseActions,
    mapModel: ReinventedMapViewModel,
): ReinventedPulseActions {
    var opened by rememberSaveable { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (opened) {
            opened = false
            mapModel.refresh()
        }
    }
    return remember(actions) {
        actions.copy(onWatch = {
            opened = true
            actions.onWatch()
        })
    }
}

/** Plays a Moment, or a person's ring, in today's viewer. */
private class ReinventedWatch(
    private val viewModel: ReinventedPulseViewModel,
    private val onWatch: () -> Unit,
    /** A kept card's byline: its author's profile (the card closes first). */
    private val onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
) {
    /** A kept Moment whose time is over, shown as its kept card (never today's viewer's "ended"). */
    var kept by mutableStateOf<MomentDto?>(null)

    fun moment(moment: MomentDto) {
        // A cached live row may outlast its Moment. Only the author's kept post opens as a kept card.
        if (moment.kept && moment.endedNow()) {
            kept = moment
            return
        }
        // A Moment of a Retake opens the Retake (CONTRACT 8e), not the viewer.
        if (MomentRetakeState.opens(moment)) return
        // So does a Moment of a convergence's piece (8h).
        if (MomentConvergenceState.opens(moment)) return
        // And a pinboard's Moment opens the board (8i).
        if (MomentPinboardState.opens(moment)) return
        viewModel.watch(moment)
        onWatch()
    }

    fun ring(ring: MomentRingDto) {
        viewModel.watch(ring)
        onWatch()
    }

    /**
     * A map group at one spot, its pins lead first (2026-12-01: the circle said 3 and the viewer had 1): their Moments as
     * one run, each person's from their first new one, the lead's first. Pins that open elsewhere stay out ([runOf]);
     * false when the lead is one of them or nothing else joins it: the lead then opens as before.
     */
    fun group(pins: List<ReinventedMapItem>): Boolean {
        if (pins.size < 2) return false
        val viewer = viewModel.viewer
        val lead = pins.first().runOf(viewer) ?: return false
        // A kept Moment that is also in a ring plays once.
        val played = mutableSetOf<String>()
        val rings =
            (listOf(lead) + pins.drop(1).mapNotNull { it.runOf(viewer) }).mapNotNull { ring ->
                ring.copy(moments = ring.moments.filter { played.add(it.id) }).takeIf { it.moments.isNotEmpty() }
            }
        if (rings.size < 2) return false
        viewModel.watchRings(rings)
        onWatch()
        return true
    }

    /** The kept card while one is open. */
    @Composable
    fun KeptCard() {
        val author =
            onOpenAuthor?.let { open ->
                { link: PulseAuthorLink ->
                    kept = null
                    open(link)
                }
            }
        kept?.let { ReinventedKeptCardSheet(it, onOpenAuthor = author) { kept = null } }
    }

    /** A pinboard's piece (8i) plays as itself, not as its board, which waits under the viewer. */
    fun piece(moment: MomentDto) {
        viewModel.watch(moment)
        onWatch()
    }

    /** "Tonight in <town>" (8k): the film's Moments, oldest first, as one run. */
    fun run(moments: List<MomentDto>) {
        if (moments.isEmpty()) return
        viewModel.watchRun(moments)
        onWatch()
    }
}

/** What the following list (PHASE-6 B) reads and where its taps go. */
private class FollowPane(
    val follow: ReinventedFollowViewModel,
    val viewModel: ReinventedPulseViewModel,
    val mapModel: ReinventedMapViewModel,
    val watch: ReinventedWatch,
    val actions: ReinventedPulseActions,
    /** Without a place (2026-11-29): the row "2 from your people, without a place ›" opens them. */
    val filters: ReinventedFiltersViewModel,
    /** ✕ on the place searched (2026-11-29), and "Back to where I am" (2026-12-04): the map flies to the person's place. */
    val onClearPlace: () -> Unit = {},
    /** Empty-state "Post here" opens the same Moment/Post chooser as +. */
    val onCreate: () -> Unit = {},
)

/** The place searched in the lens (2026-11-29); Close circle or Explore lets it go (a search there comes back to Around me). */
@Composable
private fun rememberSearchedPlace(
    followModel: ReinventedFollowViewModel,
    reach: String,
): ReinventedSearchedPlace? {
    val searched by followModel.searched.collectAsStateWithLifecycle()
    LaunchedEffect(reach) { if (reach != ReinventedPulseViewModel.AROUND) followModel.clearPlace() }
    return searched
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

/**
 * The list while it follows the map: what is on the map now, Alive right now first, pulled down to read again. A first
 * tap on a row lights its pin while the map is visible. At full height a searched row opens on the first tap. A pin tapped
 * on the map ([pinPicked]) brings the list back to its top once the new area's rows are there (that pin's row first).
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
private fun ReinventedFollowPane(
    pane: FollowPane,
    nowMs: Long,
    listState: LazyListState,
    mapVisible: Boolean,
    pinPicked: MutableState<Boolean>,
    modifier: Modifier = Modifier,
) {
    val strip by pane.viewModel.strip.collectAsStateWithLifecycle()
    val follow by pane.follow.state.collectAsStateWithLifecycle()
    val searched by pane.follow.searched.collectAsStateWithLifecycle()
    val openNoPlace = rememberOpenNoPlace(pane.filters)
    LaunchedEffect(follow.list.items) {
        if (pinPicked.value && !follow.stale) {
            pinPicked.value = false
            listState.animateScrollToItem(0)
        }
    }
    val mapModel = pane.mapModel
    val select = { pin: ReinventedMapItem?, open: () -> Unit ->
        if (!mapVisible || pin == null || mapModel.state.value.focused == pin.id) open() else mapModel.focus(pin)
    }
    val mapNow by mapModel.state.collectAsStateWithLifecycle()
    val nextTime = nextWiderTime(mapNow.time)
    val listActions =
        ReinventedListActions(
            cards =
                reinventedCardActions(pane.follow.cards) { id ->
                    select(mapModel.state.value.pinForPost(id)) { pane.actions.onOpenPost(id) }
                },
            onOpenMoment = { moment -> select(mapModel.state.value.pinForMoment(moment.id)) { pane.watch.moment(moment) } },
            onRefresh = pane.follow::refresh,
            onLoadMore = pane.follow::loadMore,
            onShowCircle = { pane.viewModel.pickReach(ReinventedPulseViewModel.CLOSE, pane.viewModel.state.value.miles) },
            onShowOnMap = mapModel::flyTo,
            onNearMe = mapModel::nearMe,
            viewer = pane.viewModel.viewer,
            onOpenNoPlace = openNoPlace,
            onOpenAuthor = pane.actions.onOpenAuthor,
            onZoomOut = mapModel::zoomOut,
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
    val stripActions =
        ReinventedStripActions(onOpenMoment = pane.watch::moment, onOpenPlan = pane.actions.onOpenPlan, onOpenRing = pane.watch::ring)
    val pull =
        rememberPullRefreshState(refreshing = false, onRefresh = {
            pane.follow.refresh()
            mapModel.refresh()
            pane.viewModel.readStrip()
            // The reach's own list failed at open and nothing else asks it again from here.
            if (pane.viewModel.state.value.items.isEmpty()) pane.viewModel.refresh()
        })
    // The plans' tickets on the part of the map the list follows: its empty note names them (the list holds none).
    val followNow by pane.follow.state.collectAsStateWithLifecycle()
    val plansHere = reinventedPlansIn(mapNow.items, followNow.box)
    Column(modifier) {
        // "Back to where I am" (2026-12-04) stays over the list: the map is covered and no place is searched, so the full
        // list is here only because the map was left away from the person's own place.
        if (!mapVisible && searched == null) ReinventedOwnPlaceChip(pane.onClearPlace)
        Box(Modifier.weight(1f).clipToBounds().pullRefresh(pull)) {
            ReinventedFollowList(
                pane.follow,
                nowMs,
                listState,
                listActions,
                plansHere = plansHere,
                top =
                    followTop(
                        searched,
                        pane.onClearPlace,
                        strip?.takeIf { !it.isEmpty }?.let { alive -> { ReinventedAliveStrip(alive, stripActions) } },
                    ),
            )
            PullRefreshIndicator(false, pull, Modifier.align(Alignment.TopCenter))
        }
    }
}

/** What the list pane draws. */
private data class ReinventedPane(
    val state: ReinventedPulseState,
    val cards: List<PulsePostCardContent>,
    val nowMs: Long,
    val listState: LazyListState,
    /** The row "2 from your people, without a place ›" (2026-11-29); null once they are open. */
    val onOpenNoPlace: (() -> Unit)? = null,
    val onCreate: () -> Unit = {},
)

/** The list with Alive right now over it, pulled down to read everything again. */
@OptIn(ExperimentalMaterialApi::class)
@Composable
@Suppress("LongParameterList") // The pane, its two view-models, and where its taps go.
private fun ReinventedListPane(
    pane: ReinventedPane,
    viewModel: ReinventedPulseViewModel,
    mapModel: ReinventedMapViewModel,
    watch: ReinventedWatch,
    actions: ReinventedPulseActions,
    onToMiddle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state = pane.state
    val strip by viewModel.strip.collectAsStateWithLifecycle()
    val pull =
        rememberPullRefreshState(refreshing = state.refreshing, onRefresh = {
            viewModel.refresh()
            mapModel.refresh()
            viewModel.readStrip()
        })
    val mapNow by mapModel.state.collectAsStateWithLifecycle()
    val nextTime = nextWiderTime(mapNow.time)
    val listActions =
        ReinventedListActions(
            cards = reinventedCardActions(viewModel.cards, actions.onOpenPost),
            onOpenMoment = watch::moment,
            onRefresh = viewModel::refresh,
            onLoadMore = viewModel::loadMore,
            onShowCircle = { viewModel.pickReach(ReinventedPulseViewModel.CLOSE, state.miles) },
            onShowOnMap = { point ->
                mapModel.flyTo(point)
                onToMiddle()
            },
            onNearMe = mapModel::nearMe,
            onExplore = { viewModel.pickReach(ReinventedPulseViewModel.EXPLORE, state.miles) },
            onKeepExploring = viewModel::keepExploring,
            viewer = viewModel.viewer,
            onOpenRun = watch::run,
            onOpenNoPlace = pane.onOpenNoPlace,
            onOpenAuthor = actions.onOpenAuthor,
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
    val stripActions = ReinventedStripActions(onOpenMoment = watch::moment, onOpenPlan = actions.onOpenPlan, onOpenRing = watch::ring)
    Box(modifier.pullRefresh(pull)) {
        ReinventedPulseList(
            state,
            pane.cards,
            pane.nowMs,
            pane.listState,
            listActions,
            // Alive right now is local: Explore has none.
            top =
                strip?.takeIf { !it.isEmpty && state.reach != ReinventedPulseViewModel.EXPLORE }?.let { alive ->
                    { ReinventedAliveStrip(alive, stripActions) }
                },
        )
        PullRefreshIndicator(state.refreshing, pull, Modifier.align(Alignment.TopCenter))
    }
}

/**
 * The map and the list: on a phone the map behind and the list a sheet over it ([ReinventedOverMap]); on a window 700 dp
 * wide or more (a tablet, an open foldable) the list a floating panel at the left over the whole map ([ReinventedPanelLayout]).
 */
@Composable
// What the layout shows, its height, and where each part's taps go; the phone's and the wide window's parts, built once.
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
private fun ReinventedPulseLayout(
    height: ReinventedHeight,
    onHeight: (ReinventedHeight) -> Unit,
    state: ReinventedPulseState,
    filtersModel: ReinventedFiltersViewModel,
    followModel: ReinventedFollowViewModel,
    onPinPicked: () -> Unit,
    actions: ReinventedPulseActions,
    onPickReach: (String, Int) -> Unit,
    onPickCircle: (String, String) -> Unit,
    mapModel: ReinventedMapViewModel,
    onOpenMoment: (MomentDto) -> Unit,
    onOpenRing: (MomentRingDto) -> Unit,
    // A map group's pins, lead first, as one run in the viewer; false when it plays none (ReinventedWatch.group).
    onOpenGroup: (List<ReinventedMapItem>) -> Boolean,
    atlas: ReinventedAtlasHook,
    onAdd: () -> Unit,
    list: @Composable (Modifier, Boolean) -> Unit,
) {
    val pulseMap by mapModel.state.collectAsStateWithLifecycle()
    val postings by mapModel.postings.collectAsStateWithLifecycle()
    val spotlightId by mapModel.spotlightId.collectAsStateWithLifecycle()
    // The phone and wide layouts host the same list under different map controls.
    var guessSpotsOpen by rememberSaveable { mutableStateOf(false) }
    var askedPostingId by rememberSaveable { mutableStateOf<String?>(null) }
    var spotPins by remember { mutableStateOf<List<ReinventedMapItem>?>(null) }
    // In My Atlas the map's pins are the person's own kept Moments.
    val mapState = if (atlas.on) pulseMap.copy(items = atlas.pins, deck = atlas.pins, atlas = true) else pulseMap
    val flight by mapModel.flight.collectAsStateWithLifecycle()
    val camera = rememberReinventedCamera(pulseMap.center)
    ReinventedMapBackFromExplore(state.reach, camera, pulseMap.center)
    // PHASE-6 A1, A2 and PHASE-5 B: the lens, Ask the map and Listen, the filters and the rail.
    val tools =
        rememberPhoneTools(
            ReinventedToolsInput(
                height,
                onHeight,
                atlas,
                mapState,
                mapModel,
                camera,
                filtersModel,
                // A place picked in the lens (2026-11-29): Close circle or Explore becomes Around me; the list follows it.
                onPlace = { place ->
                    mapModel.firstLook.moved()
                    if (state.reach != ReinventedPulseViewModel.AROUND) onPickReach(ReinventedPulseViewModel.AROUND, state.miles)
                    followModel.search(place)
                },
                onLocate = {
                    mapModel.firstLook.moved()
                    followModel.clearPlace()
                },
                pickers =
                    ReinventedPulseLensPickers(
                        onPickBusiness = { biz ->
                            val bizId = biz.businessUserId
                            if (bizId != null) {
                                actions.onOpenAuthor?.invoke(PulseAuthorLink.Business(bizId))
                            } else if (biz.listingId != null) {
                                openPulseListing(biz.listingId, biz.lat, biz.lng)
                            } else if (biz.lat != null && biz.lng != null) {
                                mapModel.flyTo(app.pantopus.android.data.pulse.ReinventedPoint(biz.lat, biz.lng))
                                if (height == ReinventedHeight.List) onHeight(ReinventedHeight.Middle)
                            }
                        },
                        onPickPost = { post ->
                            if (post.kind == "moment") DeepLinkRouter.handle("/moments/${post.id}") else actions.onOpenPost(post.id)
                        },
                        onPickPlan = { plan -> actions.onOpenPlan(plan.id) },
                        onPickPerson = { person -> actions.onOpenAuthor?.invoke(PulseAuthorLink.Person(person.id)) },
                    ),
            ),
        )
    val clearPlace = { followModel.clearPlace(home = true) }
    // ✕ on the place's pill: the map flies back to the person's own place (the sheet steps down from full to show it).
    var mapRest by remember { mutableStateOf<ReinventedHeight?>(null) }
    val heightNow by rememberUpdatedState(height)
    val onHeightNow by rememberUpdatedState(onHeight)
    LaunchedEffect(followModel) {
        followModel.flyHome.collect {
            if (heightNow == ReinventedHeight.List) onHeightNow(ReinventedHeight.Middle)
            mapModel.flyHere(zoomIn = true)
        }
    }
    BoxWithConstraints(
        modifier =
            Modifier.fillMaxSize().background(
                PantopusColors.appBg,
            ).semantics { testTagsAsResourceId = true }.testTag("reinventedPulse"),
    ) {
        val wide = reinventedPanel(maxWidth)
        val wideNow by rememberUpdatedState(wide)
        // A card swiped to, or a place tapped in the list: the map glides there.
        LaunchedEffect(flight) {
            val flown = flight ?: return@LaunchedEffect
            val to = flown.point
            mapModel.firstLook.moved()
            if (!wide) {
                // Row and pin taps can move the sheet. Google Maps must receive that rest's padding before the flight.
                snapshotFlow { wideNow || mapRest == heightNow }.first { it }
                withFrameNanos { }
            }
            val at = LatLng(to.latitude, to.longitude)
            val move = if (flown.zoomIn) CameraUpdateFactory.newLatLngZoom(at, OPEN_ZOOM) else CameraUpdateFactory.newLatLng(at)
            // Taken once it lands or a hand stops it ([ReinventedMapViewModel.landed]); left unfinished (Pulse left the
            // screen meanwhile), it is flown the next time.
            try {
                camera.animate(move, FLY_MS)
            } finally {
                if (isActive) mapModel.landed(flown.serial)
            }
        }
        // Empty state "Zoom out": step the camera back cleanly without jumping center.
        LaunchedEffect(mapModel, camera) {
            mapModel.zoomOuts.collect {
                val target = (camera.position.zoom - ZOOM_OUT_STEP).coerceAtLeast(MIN_ZOOM_OUT)
                camera.animate(CameraUpdateFactory.zoomTo(target), FLY_MS)
            }
        }
        // PHASE-6 B: Around me's list is what the map shows now: at peek and half on a phone, in the open panel when wide.
        val followable = !atlas.on && state.reach == ReinventedPulseViewModel.AROUND
        val searched by followModel.searched.collectAsStateWithLifecycle()
        // At full, only while a place is searched (2026-11-29) or, on a phone, the map was left away from the person's own
        // place (2026-12-04): the list keeps the area it last read.
        val covered = height == (if (wide) ReinventedHeight.Map else ReinventedHeight.List)
        val away = rememberAwayFromOwnPlace(mapModel, followModel)
        val followOn = followable && (!covered || searched != null || (!wide && away))
        LaunchedEffect(followOn) { followModel.follow(followOn) }
        ReinventedMapGoesToPerson(mapModel, camera, elsewhere = atlas.on || searched != null)
        val follow = rememberFollowArea(camera, followModel, followOn)
        val open = { item: ReinventedMapItem, pins: List<ReinventedMapItem> ->
            mapModel.firstLook.moved()
            if (!atlas.on && pins.needsSpotSheet()) {
                spotPins = pins
            } else if (followOn && item !is ReinventedMapItem.Ticket && mapState.focused != item.id) {
                // Following, a first tap on a pin lights it and the map glides there (its row comes first); a second opens it.
                mapModel.focus(item)
                if (height == ReinventedHeight.Map) onHeight(ReinventedHeight.Middle)
                onPinPicked()
            } else if (atlas.on || !onOpenGroup(pins)) {
                // A group at one spot plays as one run; a lone pin, or a group whose lead opens elsewhere, as before.
                openPin(item, atlas, actions, onOpenMoment, onOpenRing)
            }
        }
        val parts =
            ReinventedLayoutParts(
                header = { modifier ->
                    ReinventedPulseHeader(
                        height = height,
                        state = state,
                        onOpenMenu = actions.onOpenMenu,
                        onHeight = onHeight,
                        onPickReach = onPickReach,
                        atlas = atlas.on,
                        onAtlas = atlas.onToggle,
                        overList = !wide && height == ReinventedHeight.List,
                        onPickCircle = onPickCircle,
                        lens = tools.lens,
                        lensActions = tools.lensActions,
                        onPullDown = { if (!atlas.on) tools.filtersOpen.value = true },
                        modifier = modifier,
                        searched = searched,
                        onClearPlace = clearPlace,
                    )
                },
                map = { padding ->
                    ReinventedPulseMap(
                        state = mapState,
                        camera = camera,
                        highlights =
                            ReinventedPulsePosting(
                                focused = mapState.focused.takeIf { height == ReinventedHeight.Map || followOn },
                                postings = postings,
                                avatarUrl = mapModel.viewerAvatarUrl,
                                spotlightId = spotlightId,
                                viewerId = mapModel.viewerId,
                                onTapPosting = { askedPostingId = it.momentId },
                            ),
                        padding = padding,
                        onMoved = { box ->
                            atlas.onMoved(box)
                            if (!atlas.on) mapModel.moved(box)
                            follow.read()
                        },
                        onOpen = open,
                    )
                },
                mapExtras = { chip ->
                    if (!atlas.on) ReinventedGuessSpotsChip(mapState, onOpen = { guessSpotsOpen = true }, modifier = chip)
                },
                add = { modifier -> AddButton(onAdd, modifier) },
                onAdd = onAdd,
                list = list,
                postWindow = { avoid ->
                    ReinventedPostWindowHost(avoid) { postId ->
                        if (!atlas.on) WindowPostActions(postId, following = followOn)
                    }
                },
            )
        if (guessSpotsOpen) {
            ReinventedGuessSpotsSheet(mapState.guessSpots, onWatch = actions.onWatch, onDismiss = { guessSpotsOpen = false })
        }
        spotPins?.let { pins ->
            ReinventedSpotSheet(
                items = pins,
                onSelect = { picked -> openPin(picked, atlas, actions, onOpenMoment, onOpenRing) },
                onWatchMoments = { onOpenGroup(it) },
                onDismiss = { spotPins = null },
            )
        }
        ReinventedPostingDialog(mapModel, askedPostingId, onDismissAsked = { askedPostingId = null })
        ReinventedFiltersHost(tools, mapState.time, mapModel, wide)
        val followState by followModel.state.collectAsStateWithLifecycle()
        // The wider first look (2026-11-29): an empty opening view looks wider, once a visit; asking the map is a move too.
        ReinventedFirstLookHooks(mapModel.firstLook, camera, followOn && searched == null, followState, pulseMap) { follow.openPart }
        val asked by tools.ask.state.collectAsStateWithLifecycle()
        LaunchedEffect(asked.q) { if (asked.q != null) mapModel.firstLook.moved() }
        LaunchedEffect(asked.answer?.headline) {
            if (asked.answer != null && height == ReinventedHeight.Map) onHeight(ReinventedHeight.Middle)
        }
        val onAskCitation: (LivingAskCitationDto) -> Unit = { citation ->
            when (citation.kind) {
                "post" -> actions.onOpenPost(citation.id)
                "moment" -> DeepLinkRouter.handle("/moments/${citation.id}")
                "plan" -> actions.onOpenPlan(citation.id)
                "business", "listing" -> {
                    val bizId = citation.businessUserId
                    if (bizId != null) {
                        actions.onOpenAuthor?.invoke(PulseAuthorLink.Business(bizId))
                    } else if (citation.listingId != null) {
                        openPulseListing(citation.listingId, citation.lat, citation.lng)
                    } else if (citation.lat != null && citation.lng != null) {
                        mapModel.flyTo(app.pantopus.android.data.pulse.ReinventedPoint(citation.lat, citation.lng))
                    }
                }
                else ->
                    if (citation.lat != null && citation.lng != null) {
                        mapModel.flyTo(app.pantopus.android.data.pulse.ReinventedPoint(citation.lat, citation.lng))
                    }
            }
        }
        val partsWithAnswer =
            ReinventedLayoutParts(
                header = parts.header,
                map = parts.map,
                mapExtras = parts.mapExtras,
                add = parts.add,
                onAdd = parts.onAdd,
                list = { modifier, peeking ->
                    Column(modifier) {
                        val answer = asked.answer
                        if (answer != null && !atlas.on) {
                            ReinventedPulseAnswerCard(
                                answer = answer,
                                fallbackTime = asked.fallbackTime,
                                fallbackCount = asked.fallbackCount,
                                onCitation = onAskCitation,
                                onSwitchAllTime = {
                                    val prevQ = asked.q ?: return@ReinventedPulseAnswerCard
                                    mapModel.pickTime("all")
                                    tools.ask.mapAt(mapState.answered ?: defaultPulseBox(mapState.center), "all", mapState.items)
                                    tools.ask.ask(prevQ)
                                },
                                onClear = tools.ask::clear,
                            )
                        }
                        list(Modifier.weight(1f).clipToBounds(), peeking)
                    }
                },
                postWindow = parts.postWindow,
            )
        // The note goes under the filters' pill while one shows.
        val noteTop = if (reinventedFilterLine(tools.applied, tools.filters, tools.rail.time) != null) LOOK_UNDER_PILL else 0.dp
        // Before the first answer for this area the line names only the time: never "Nothing here yet" before a read.
        val line =
            if (followOn) {
                reinventedFollowLine(followState, mapState.time, reinventedPlansIn(pulseMap.items, followState.box))
                    ?: reinventedWhenWords(mapState.time)
            } else {
                reinventedSheetLine(mapState.items.size, mapState.time, atlas.on)
            }
        // PHASE-6 H: after a failed or slow read the last rows stay and the header offers to try again. (Without a place is
        // a row at the list's end now, 2026-11-29.)
        val retry: @Composable () -> Unit = {
            if (followOn && followState.failed) ReinventedFollowRetry(followModel::refresh)
        }
        val lineDim = followOn && followState.stale
        if (wide) {
            val size = maxWidth to maxHeight
            // PHASE-6 N: Filters float as a card at the right, brought in by the right edge or the rail's button.
            val wideFilters =
                ReinventedWideFilters(tools.filtersOpen, enabled = !atlas.on) { modifier, onClose ->
                    ReinventedFiltersCard(tools, mapState.time, mapModel, modifier, onClose)
                }
            val end: @Composable RowScope.() -> Unit = { retry() }
            ReinventedPanelLayout(
                height,
                onHeight,
                size,
                line,
                partsWithAnswer,
                end,
                follow::uncovered,
                lineDim,
                wideFilters,
            ) { top, left ->
                ReinventedPhoneOverMap(tools, top, left, REINVENTED_PANEL, atlas.on, camera.isMoving, mapModel)
                ReinventedFirstLookNote(mapModel.firstLook, top + noteTop, left)
            }
        } else {
            val sheetEnd: @Composable RowScope.(ReinventedHeight) -> Unit = { settled ->
                retry()
                if (settled == ReinventedHeight.List) ReinventedSheetHeaderAdd(onAdd)
            }
            val phone = maxHeight to maxWidth
            ReinventedOverMap(
                height,
                onHeight,
                phone,
                line,
                partsWithAnswer,
                sheetEnd,
                follow::uncovered,
                onMapRest = { mapRest = it },
                lineDim = lineDim,
            ) { top ->
                ReinventedPhoneOverMap(tools, top, 0.dp, null, atlas.on, camera.isMoving, mapModel)
                ReinventedFirstLookNote(mapModel.firstLook, top + noteTop)
            }
        }
    }
}

/**
 * On a phone (PHASE-6 A): the map is the screen, the header over it, and the list a sheet over the map at three rests
 * ([ReinventedSheet]), moved only by its header. + rides over the sheet up to half and sits in its header at full.
 */
@Composable
@Suppress("LongParameterList") // Its rest and size, the parts, the sheet's line and end, and what goes over the map.
private fun BoxScope.ReinventedOverMap(
    height: ReinventedHeight,
    onHeight: (ReinventedHeight) -> Unit,
    size: Pair<Dp, Dp>,
    line: String,
    parts: ReinventedLayoutParts,
    sheetEnd: @Composable RowScope.(ReinventedHeight) -> Unit,
    onUncovered: (left: Float, top: Float, right: Float, bottom: Float) -> Unit,
    onMapRest: (ReinventedHeight) -> Unit,
    lineDim: Boolean,
    overMap: @Composable BoxScope.(top: Dp) -> Unit,
) {
    val (full, width) = size
    val density = LocalDensity.current
    var headerPx by remember { mutableIntStateOf(0) }
    val header = with(density) { headerPx.toDp() }
    // PHASE-6 A3: the half rest against the window, so today's tab bar sliding away never moves the sheet.
    val (half, placed) = rememberReinventedHalf()
    Box(Modifier.matchParentSize().then(placed))
    val sheet = rememberReinventedSheet(height, onHeight, header, full, half)
    val settled = sheet.settledValue
    // The map keeps its middle in the part neither the top line nor the sheet covers once it rests (never re-laid while it
    // moves), so a pin or a place the map glides to ends in the clear part (decided at 22:55 for the three apps).
    val covered =
        with(density) { full - reinventedSheetTop(settled, header.toPx(), full.toPx(), REINVENTED_SHEET_PEEK.toPx(), half).toDp() }
    // The map as tall as the window under the box's top, whatever today's tab bar does: it is never resized while a list
    // scrolls, so what it shows (and the list that follows it) stays put; its bottom padding counts the extra height.
    val (below, placedBelow) = rememberReinventedBelow()
    Box(Modifier.matchParentSize().then(placedBelow))
    val mapHeight = below?.let { with(density) { it.toDp() } }?.coerceAtLeast(full) ?: full
    Box(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).height(mapHeight)) {
        // The top line's share stops at half of what the sheet leaves (at List the sheet covers the map: never a padding as tall).
        parts.map(PaddingValues(top = minOf(header, (full - covered) / 2), bottom = covered + (mapHeight - full)))
    }
    // What the map shows uncovered, between the top line and the sheet once it rests: the list follows it there.
    LaunchedEffect(settled, headerPx, covered, full, width) {
        onMapRest(settled)
        with(density) { onUncovered(0f, headerPx.toFloat(), width.toPx(), (full - covered).toPx()) }
    }
    ReinventedSheet(
        sheet = sheet,
        top = header,
        full = full,
        line = line,
        headerEnd = { sheetEnd(settled) },
        // PHASE-6 C: the list one step smaller (its rows, today's cards, the strip); today's files untouched.
        list = { modifier -> ReinventedOneStepDown { parts.list(modifier, settled != ReinventedHeight.List) } },
        half = half,
        lineDim = lineDim,
    )
    parts.header(Modifier.onSizeChanged { headerPx = it.height })
    // "Guess the spot" stands at the bottom left over the sheet at peek, level with +; the top is the rail's and the pill's.
    if (settled == ReinventedHeight.Map) {
        val chip = Modifier.align(Alignment.TopStart).padding(top = full - REINVENTED_SHEET_PEEK - GUESS_LIFT, start = Spacing.s4)
        parts.mapExtras(this, chip)
    }
    // + is ADD_SIZE high, with its own bottom padding under it: its edge stands 12 dp over the sheet's.
    ReinventedSheetAdd(sheet, header, full, ADD_SIZE, parts.add, half)
    // The rail, the pill and the lens's suggestions, over the map (the full sheet covers the map: none then).
    if (settled != ReinventedHeight.List || sheet.targetValue != ReinventedHeight.List) overMap(header)
}

/** + : asks "Moment or Post?" ([ReinventedCreateChooser]), then opens the Studio or the Pulse composer. */
@Composable
private fun AddButton(
    onAdd: () -> Unit,
    modifier: Modifier = Modifier,
) {
    FloatingActionButton(
        onClick = onAdd,
        containerColor = PantopusColors.primary600,
        shape = CircleShape,
        modifier =
            modifier
                .padding(end = Spacing.s4, bottom = Spacing.s4)
                .size(ADD_SIZE)
                .testTag("reinventedPulse.add")
                .semantics { contentDescription = "Create" },
    ) {
        PantopusIconImage(icon = PantopusIcon.Plus, contentDescription = null, size = 26.dp, strokeWidth = 2.6f, tint = Color.White)
    }
}

/** A pin in My Atlas opens its kept Moment there; elsewhere as [openMapItem]. */
private fun openPin(
    item: ReinventedMapItem,
    atlas: ReinventedAtlasHook,
    actions: ReinventedPulseActions,
    onOpenMoment: (MomentDto) -> Unit,
    onOpenRing: (MomentRingDto) -> Unit,
) {
    if (atlas.on && item is ReinventedMapItem.Kept) atlas.onOpen(item.kept.moment) else openMapItem(item, actions, onOpenMoment, onOpenRing)
}

/** A pin on the map: a ring plays its Moments, a mark opens its post, a kept Moment plays, a ticket opens its plan. */
private fun openMapItem(
    item: ReinventedMapItem,
    actions: ReinventedPulseActions,
    onOpenMoment: (MomentDto) -> Unit,
    onOpenRing: (MomentRingDto) -> Unit,
) {
    when (item) {
        is ReinventedMapItem.Ring -> onOpenRing(item.ring)
        is ReinventedMapItem.Mark -> actions.onOpenPost(item.mark.post.id)
        is ReinventedMapItem.Kept -> onOpenMoment(item.kept.moment)
        is ReinventedMapItem.Ticket -> actions.onOpenPlan(item.ticket.id)
    }
}

/**
 * What a pin adds to a map group's run in the viewer ([ReinventedWatch.group]): a ring's Moments, or someone's kept
 * Moment while it is live. Null for a pin that opens elsewhere: a post, a plan, a kept Moment that has ended (its kept
 * card) or that opens its Retake, sky or board.
 */
private fun ReinventedMapItem.runOf(viewer: String?): MomentRingDto? =
    when (this) {
        is ReinventedMapItem.Ring -> ring.takeIf { it.moments.isNotEmpty() }
        is ReinventedMapItem.Kept ->
            kept.moment
                .takeUnless { it.endedNow() || it.shownRetake != null || it.shownConvergence != null || it.shownPinboard != null }
                ?.asRing(viewer)
        is ReinventedMapItem.Mark, is ReinventedMapItem.Ticket -> null
    }

private fun nextWiderTime(current: String): Pair<String, String>? =
    when (current) {
        "live", "today" -> "week" to "This week"
        "week" -> "all" to "All time"
        else -> null
    }

private const val ZOOM_OUT_STEP = 1.5f
private const val MIN_ZOOM_OUT = 2f
private val ADD_SIZE = 58.dp
private val GUESS_LIFT = 60.dp
private val LOOK_UNDER_PILL = 48.dp
private const val MINUTE_MS = 60_000L
private const val FLY_MS = 600
