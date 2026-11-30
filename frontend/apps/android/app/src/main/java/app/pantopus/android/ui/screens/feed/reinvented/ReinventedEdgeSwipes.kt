@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChangeIgnoreConsumed
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * PHASE-6 N on Android's wide window (the founder, 2026-11-28: "filters can be brought in and out by gesture swiping from
 * side ... and floating list view of posts can be brought in and out by gesture as well"): a swipe in from the left edge
 * brings the list window back where it last stood; a fling of its header toward the nearer side, or a swipe outward from
 * the left edge strip on the map, puts it away, and a small tab with the count stays at that edge. A swipe in from the
 * right edge brings the Filters card in at the right; a swipe on it toward the right edge, a tap outside it, its close or
 * Back puts it away.
 *
 * Android's gesture navigation keeps both side edges for Back, and Back must always work (PHASE-6 G), so nothing is taken
 * from the system: each strip is the 24 dp just inside the system's gesture inset (the screen's very edge with three
 * buttons), and the tab and the rail's Filters button do the same for anyone. A strip only watches: it claims a touch
 * once it is a sideways swipe past the touch slop in a direction it has a use for; a tap, a vertical drag, two fingers,
 * a row or the strip inside the list window, and the map keep their touches (one owner per touch, PHASE-6 D).
 */

/** A side edge of the wide window. */
internal enum class ReinventedSide { Left, Right }

/** What the wide window's edges do now; rebuilt each composition and read when a touch comes. */
internal class ReinventedEdgeRules(
    /** The left and right strips, in px across the layout. */
    val left: ClosedFloatingPointRange<Float>,
    val right: ClosedFloatingPointRange<Float>,
    /** A sideways swipe from [side], [inward] or not, that landed at [at]: true when the edge did something with it. */
    val onSwipe: (side: ReinventedSide, inward: Boolean, at: Offset) -> Boolean,
    /** A tap anywhere (never eaten: what is under it gets it too). */
    val onTap: (at: Offset) -> Unit,
)

/**
 * Watches every touch on the wide window before what is under it (the map, the list window, the rail) and claims only a
 * sideways swipe that starts in an edge strip and that [ReinventedEdgeRules.onSwipe] takes; the rest goes on untouched.
 */
internal fun Modifier.reinventedEdgeSwipes(rules: State<ReinventedEdgeRules>): Modifier =
    pointerInput(rules) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val touch = EdgeTouch(down.id, rules.value.sideAt(down.position.x), down.position, viewConfiguration.touchSlop)
            while (touch.watching) touch.next(awaitPointerEvent(PointerEventPass.Initial), rules.value)
        }
    }

/** Which strip [x] (px across the layout) falls in, if any. */
private fun ReinventedEdgeRules.sideAt(x: Float): ReinventedSide? =
    when (x) {
        in left -> ReinventedSide.Left
        in right -> ReinventedSide.Right
        else -> null
    }

/** One touch as the edge strips watch it, from its first [start] (in the strip at [side], or in none) to its lift. */
private class EdgeTouch(
    private val id: PointerId,
    private val side: ReinventedSide?,
    private val start: Offset,
    private val slop: Float,
) {
    /** Still watched: false once it is left to what is under it, or lifted. */
    var watching = true
        private set
    private var claimed = false
    private var travel = Offset.Zero

    fun next(
        event: PointerEvent,
        rules: ReinventedEdgeRules,
    ) {
        val change = event.changes.firstOrNull { it.id == id }
        when {
            // Gone, or a second finger (the map's pinch or twist) before it was claimed: leave it.
            change == null || (!claimed && event.changes.size > 1) -> watching = false
            !change.pressed -> lift(change, rules)
            claimed -> change.consume()
            else -> move(change, rules)
        }
    }

    private fun lift(
        change: PointerInputChange,
        rules: ReinventedEdgeRules,
    ) {
        // Android cancels this touch when its Back gesture takes over. Keep the card open for its Back handler.
        if (!claimed && change.changedToUp() && (change.position - start).getDistance() <= slop) rules.onTap(change.position)
        watching = false
    }

    /** Past the slop it is the strip's only as a sideways swipe the rules take; else it is left to what is under it. */
    private fun move(
        change: PointerInputChange,
        rules: ReinventedEdgeRules,
    ) {
        travel += change.positionChangeIgnoreConsumed()
        if (travel.getDistance() <= slop) return
        val sideways = abs(travel.x) > abs(travel.y) * SIDEWAYS
        val inward = (side == ReinventedSide.Left) == (travel.x > 0)
        claimed = side != null && sideways && rules.onSwipe(side, inward, start)
        if (claimed) change.consume() else watching = false
    }
}

/** The Filters card on the wide window: whether it is in, whether it may come (not in My Atlas), and what it shows. */
internal class ReinventedWideFilters(
    /** The card is in: the same state the phone's Filters sheet uses, so the rail's button and the pull-down open it too. */
    val open: MutableState<Boolean>,
    val enabled: Boolean,
    /** The card in its place ([modifier]); its own close calls [onClose]. */
    val card: @Composable (modifier: Modifier, onClose: () -> Unit) -> Unit,
)

/**
 * The wide window's edges as they stand now ([size] the layout's, [window] where the list window stands, [card] the
 * Filters card while it is in), as a modifier for the layout's box: the left edge brings the list back ([onBack]) or puts
 * it away ([onAway]), the right edge brings the Filters card in or out, and a tap outside the card puts it away.
 */
@Composable
@Suppress("LongParameterList") // What the edges act on: the layout, the list window, the Filters card.
internal fun rememberReinventedWideEdges(
    size: Pair<Dp, Dp>,
    open: Boolean,
    window: DpRect,
    filters: ReinventedWideFilters,
    card: DpRect?,
    onBack: () -> Unit,
    onAway: () -> Unit,
): Modifier {
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val gestures = WindowInsets.systemGestures
    // How far the layout's left and right sides are from the window's, so only an edge that is the window's gives way to
    // the system's gesture inset.
    var sides by remember { mutableStateOf(0f to 0f) }
    val leftInset = (gestures.getLeft(density, direction) - sides.first).coerceAtLeast(0f)
    val rightInset = (gestures.getRight(density, direction) - sides.second).coerceAtLeast(0f)
    val rules =
        with(density) {
            val width = size.first.toPx()
            val strip = EDGE_STRIP.toPx()
            val railLeft = width - REINVENTED_RAIL_WIDTH.toPx()
            val windowPx = px(window)
            val cardPx = card?.let { px(it) }
            ReinventedEdgeRules(
                left = leftInset..(leftInset + strip),
                right = (width - rightInset - strip)..(width - rightInset),
                onSwipe = { side, inward, at ->
                    if (side == ReinventedSide.Left) {
                        listSwipe(inward, open, windowPx.contains(at), onBack, onAway)
                    } else {
                        filtersSwipe(inward, filters)
                    }
                },
                onTap = { at -> if (reinventedOutsideCard(at, cardPx, railLeft)) filters.open.value = false },
            )
        }
    val state = rememberUpdatedState(rules)
    return Modifier
        .onGloballyPositioned { at ->
            val x = at.positionInRoot().x
            sides = x to (at.findRootCoordinates().size.width - x - at.size.width)
        }.reinventedEdgeSwipes(state)
}

/** The left edge: in brings the list back while it is away; out, from the map beside it, puts it away. */
private fun listSwipe(
    inward: Boolean,
    open: Boolean,
    onWindow: Boolean,
    onBack: () -> Unit,
    onAway: () -> Unit,
): Boolean =
    when {
        inward && !open -> {
            onBack()
            true
        }
        !inward && open && !onWindow -> {
            onAway()
            true
        }
        else -> false
    }

/** The right edge: in brings the Filters card in; out puts it away. */
private fun filtersSwipe(
    inward: Boolean,
    filters: ReinventedWideFilters,
): Boolean =
    when {
        inward && filters.enabled && !filters.open.value -> {
            filters.open.value = true
            true
        }
        !inward && filters.open.value -> {
            filters.open.value = false
            true
        }
        else -> false
    }

private fun Density.px(rect: DpRect): Rect = Rect(rect.left.toPx(), rect.top.toPx(), rect.right.toPx(), rect.bottom.toPx())

/**
 * The Filters card in its place on the wide window: under the top line ([room]'s top), left of the rail, 360 dp wide, no
 * lower than [room]'s bottom; [onPlaced] gets where it stands (null once it is gone), for a tap outside it.
 */
@Composable
internal fun ReinventedWideFiltersCard(
    filters: ReinventedWideFilters,
    room: DpRect,
    onPlaced: (DpRect?) -> Unit,
) {
    val density = LocalDensity.current
    val right = room.right - REINVENTED_RAIL_WIDTH - 8.dp
    val left = right - REINVENTED_FILTERS_CARD
    DisposableEffect(Unit) { onDispose { onPlaced(null) } }
    filters.card(
        Modifier
            .offset(x = left, y = room.top)
            .width(REINVENTED_FILTERS_CARD)
            .heightIn(max = room.bottom - room.top)
            .onSizeChanged { onPlaced(DpRect(left, room.top, right, room.top + with(density) { it.height.toDp() })) },
    ) { filters.open.value = false }
}

/** Put away at [side], the 28 dp tab with the count ([count], when the line has one); a tap brings the list back. */
@Composable
internal fun ReinventedAwayTab(
    side: ReinventedSide,
    count: String?,
    dim: Boolean,
    onBack: () -> Unit,
    modifier: Modifier,
) {
    val left = side == ReinventedSide.Left
    val shape =
        if (left) RoundedCornerShape(topEnd = 12.dp, bottomEnd = 12.dp) else RoundedCornerShape(topStart = 12.dp, bottomStart = 12.dp)
    Box(
        contentAlignment = if (left) Alignment.CenterStart else Alignment.CenterEnd,
        modifier =
            modifier
                .size(width = EDGE_TAB + 16.dp, height = EDGE_TAB_HIGH)
                .clickable(role = Role.Button, onClick = onBack)
                .semantics { contentDescription = if (count != null) "Show the list, $count here" else "Show the list" }
                .testTag("reinventedPulse.panel.tab"),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            modifier =
                Modifier
                    .size(width = EDGE_TAB, height = 64.dp)
                    .clip(shape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, shape),
        ) {
            if (count != null) {
                Text(
                    count,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    modifier = Modifier.alpha(if (dim) 0.5f else 1f).testTag("reinventedPulse.panel.tab.count"),
                )
            }
            PantopusIconImage(
                icon = if (left) PantopusIcon.ChevronRight else PantopusIcon.ChevronLeft,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appText,
            )
        }
    }
}

/** The count at the start of the list's line ("23 here · Tonight" gives "23"), or null when it has none. */
internal fun reinventedLineCount(line: String): String? = line.takeWhile { it.isDigit() }.takeIf { it.isNotEmpty() }

/**
 * The floating card at the right of the wide window (PHASE-6 N), [content] inside it: a swipe toward the right edge, Back,
 * or [onClose] (its ✕, a tap outside it) puts it away.
 */
@Composable
internal fun ReinventedFloatingCard(
    onClose: () -> Unit,
    modifier: Modifier,
    content: @Composable () -> Unit,
) {
    BackHandler(onBack = onClose)
    val density = LocalDensity.current
    var dx by remember { mutableFloatStateOf(0f) }
    val tracker = remember { VelocityTracker() }
    val shape = RoundedCornerShape(16.dp)
    Box(
        modifier =
            modifier
                .offset { IntOffset(dx.roundToInt(), 0) }
                .shadow(8.dp, shape)
                .clip(shape)
                .background(PantopusColors.appBg.copy(alpha = 0.98f))
                .pointerInput(Unit) {
                    // Sideways only, so the card's own scroll keeps every vertical drag.
                    detectHorizontalDragGestures(
                        onDragStart = { tracker.resetTracking() },
                        onDragEnd = {
                            val fast = tracker.calculateVelocity().x > with(density) { CARD_FLING.toPx() }
                            if (fast || dx > with(density) { CARD_AWAY.toPx() }) onClose() else dx = 0f
                        },
                        onDragCancel = { dx = 0f },
                    ) { change, amount ->
                        change.consume()
                        dx = (dx + amount).coerceAtLeast(0f)
                        tracker.addPosition(change.uptimeMillis, Offset(dx, 0f))
                    }
                }.testTag("reinventedPulse.filters.card"),
    ) { content() }
}

/** The tap that closes the card falls outside it and outside the rail (whose Filters button opens and closes it). */
internal fun reinventedOutsideCard(
    at: Offset,
    card: Rect?,
    railLeft: Float,
): Boolean = card != null && !card.contains(at) && at.x < railLeft

/** How wide an edge strip is, the tab left showing when the list is away (and its height to the finger), the card's width. */
internal val EDGE_STRIP = 24.dp
internal val EDGE_TAB = 28.dp
internal val EDGE_TAB_HIGH = 72.dp
internal val REINVENTED_FILTERS_CARD = 360.dp

/** A swipe counts as sideways when it goes this many times further across than up or down. */
private const val SIDEWAYS = 1.5f

/** The card goes when dragged this far toward the right edge, or flung that fast (per second). */
private val CARD_AWAY = 64.dp
private val CARD_FLING = 800.dp
