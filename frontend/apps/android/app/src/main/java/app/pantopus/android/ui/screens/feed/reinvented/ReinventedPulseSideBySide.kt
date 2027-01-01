@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.feed.reinvented.window.WindowOriginHost
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/*
 * PHASE-6 E (the founder's points 8 and 9, 2026-11-28): on a window 700 dp wide or more (a tablet either way up, an open
 * foldable), the map fills the window and the list is a floating panel at the left, 380 dp wide and 12 dp from the edges,
 * rounded, over the map. A tab on its right edge folds it away to a 28 dp peek and back. The map counts only its
 * uncovered part as "on the map", and keeps its middle there. The top line floats at the top left in the panel's width,
 * the rail stays at the right. A narrower window (a phone, a tablet in split view) keeps the phone's sheet. On an open
 * foldable the panel sits on the left half, clear of the hinge. Heights read: Map is the panel folded away; Middle and
 * List are the panel open.
 */

/** The panel's width, its gap to the window's edges, and the tab left showing when it is folded away. */
internal val REINVENTED_PANEL = 380.dp
private val PANEL_GAP = 12.dp

/** The narrowest window that shows the panel. */
private val PANEL_WINDOW = 700.dp

/** Whether a window this wide shows the list as a floating panel over the map (PHASE-6 E). */
internal fun reinventedPanel(width: Dp): Boolean = width >= PANEL_WINDOW

/** What the two layouts (the sheet on a phone, the panel on a wide window) both draw. */
internal class ReinventedLayoutParts(
    /** The top line (and, on a phone, what floats under it). */
    val header: @Composable (Modifier) -> Unit,
    /** The live map, keeping its middle inside the padding. */
    val map: @Composable (padding: PaddingValues) -> Unit,
    /** "Guess the spot", where [chip] puts it. */
    val mapExtras: @Composable BoxScope.(chip: Modifier) -> Unit,
    /** + : the Studio, as a round button. */
    val add: @Composable (Modifier) -> Unit,
    /** What + does, for the small + in the phone's sheet header at full. */
    val onAdd: () -> Unit,
    /** The list (or My Atlas's); following: what is on the map now (PHASE-6 B), else the reach's whole list. */
    val list: @Composable (Modifier, following: Boolean) -> Unit,
    /**
     * PHASE-6 O's seam (STUDIO-AND-22's floating post window, a wide window only): drawn over the map after the list window,
     * [avoid] being where the list window stands now (so a post opens beside it). Nothing by default.
     */
    val postWindow: @Composable BoxScope.(avoid: DpRect) -> Unit = {},
)

/**
 * The wide window: the map behind everything, the list window over it (moved by its header, PHASE-6 M; in and out by the
 * edges, its header's fling and its tab, PHASE-6 N), the top line at the top left, + at the bottom right, the Filters card
 * at the right while it is in ([filters]); [overMap] draws the rail and the pill, right of [left] (the uncovered side).
 * [onUncovered] gets the map's uncovered part in pixels (left, top, right, bottom) once the window rests.
 */
@Composable
@Suppress("LongParameterList", "LongMethod") // Its rest, the parts, the window's line and end, the Filters card, the map's extras.
internal fun BoxScope.ReinventedPanelLayout(
    height: ReinventedHeight,
    onHeight: (ReinventedHeight) -> Unit,
    size: Pair<Dp, Dp>,
    line: String,
    parts: ReinventedLayoutParts,
    panelEnd: @Composable RowScope.() -> Unit,
    onUncovered: (left: Float, top: Float, right: Float, bottom: Float) -> Unit,
    lineDim: Boolean,
    filters: ReinventedWideFilters,
    overMap: @Composable BoxScope.(top: Dp, left: Dp) -> Unit,
) {
    val (width, full) = size
    val density = LocalDensity.current
    val open = height != ReinventedHeight.Map
    var headerPx by remember { mutableIntStateOf(0) }
    val header = with(density) { headerPx.toDp() }
    // PHASE-6 M: the list is a window over the whole map, moved by its header; its place is kept per orientation.
    val sideways = width > full
    val place = rememberReinventedWindowPlace(sideways)
    val bottomInset = with(density) { WindowInsets.navigationBars.getBottom(this).toDp() }
    val window = reinventedWindowWidth(width, sideways)
    val room =
        ReinventedWindowRoom(width, full, header + 8.dp, full - bottomInset - WINDOW_MARGIN, window, width - REINVENTED_RAIL_WIDTH)
    // Where it rests (and how tall it is there), and where it is drawn while a finger carries it or pulls its height.
    val rest = place.restRect(room)
    val shown = place.shown(room)
    val shownHeight = place.shownHeight(room)
    // PHASE-6 N: put away, it slides wholly off at the side it went to (from where a fling let it go), and its tab stays.
    val aside = AwaySide(place.awayRight, room, rest)
    val target = if (open) 0.dp else aside.gone(rest.left)
    val away = remember(place) { Animatable(target, Dp.VectorConverter) }
    LaunchedEffect(target) {
        if (!open && place.moved != Offset.Zero) {
            // Flung: it slides from where the finger let it go, not from its rest.
            away.snapTo(place.shown(room).x - rest.left)
            place.moved = Offset.Zero
        }
        away.animateTo(target, spring(dampingRatio = 0.86f))
    }
    // What the list follows, and where the map keeps its middle: the largest open band beside the window where it rests
    // (never re-laid while it moves); all of the map but the tab while it is away.
    val band = if (open) reinventedOpenBand(width, full, rest) else aside.uncovered
    LaunchedEffect(band, place.rested) {
        with(density) { onUncovered(band.left.toPx(), band.top.toPx(), band.right.toPx(), band.bottom.toPx()) }
    }
    // The pill and "Guess the spot" stand on the wider side beside the window, where it is drawn.
    val beside =
        when {
            !open -> aside.uncovered.left
            shown.x >= width - shown.x - window -> 0.dp
            else -> shown.x + window
        }
    val putAway = { right: Boolean ->
        place.awayRight = right
        place.keep()
        onHeight(ReinventedHeight.Map)
    }
    val flung by rememberUpdatedState(putAway)
    val drawn = DpRect(shown.x, shown.y, shown.x + window, shown.y + shownHeight)
    var card by remember { mutableStateOf<DpRect?>(null) }
    val edges = rememberReinventedWideEdges(size, open, drawn, filters, card, { onHeight(ReinventedHeight.Middle) }) { putAway(false) }
    WindowOriginHost(Modifier.matchParentSize().then(edges)) {
        // The edge observer and the map share the same touch path for pans and pinches.
        parts.map(PaddingValues(start = band.left, top = band.top, end = width - band.right, bottom = full - band.bottom))
        val shape = RoundedCornerShape(20.dp)
        Box(
            modifier =
                Modifier
                    .offset(x = shown.x + away.value, y = shown.y)
                    .width(window)
                    .height(shownHeight)
                    .shadow(8.dp, shape)
                    .clip(shape)
                    .background(PantopusColors.appBg.copy(alpha = 0.96f))
                    .testTag("reinventedPulse.panel"),
        ) {
            // Laid out at its rest height only: while the bottom handle is dragged the window's edge moves over the list,
            // and the list is laid out again once, when it is let go.
            Column(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).height(rest.bottom - rest.top)) {
                // The header is the window's handle: a drag moves it anywhere over the map, a double tap sends it home, and
                // a fling toward a side edge that would carry half of it past puts it away there (PHASE-6 N).
                val nearRight = rest.left + window / 2 > width / 2
                val handle =
                    Modifier
                        .reinventedWindowHandle(place, room) { right -> flung(right) }
                        .semantics {
                            customActions =
                                listOf(
                                    CustomAccessibilityAction("Put the list away") {
                                        putAway(nearRight)
                                        true
                                    },
                                )
                        }
                WindowHeader(line, lineDim, handle, panelEnd)
                // PHASE-6 C: the list one step smaller, as in the phone's sheet.
                val listModifier = Modifier.fillMaxWidth().weight(1f)
                ReinventedOneStepDown { parts.list(listModifier, open) }
                Spacer(Modifier.height(WINDOW_FOOTER))
            }
            ReinventedWindowHeightHandle(place, room, Modifier.align(Alignment.BottomCenter))
        }
        // "Guess the spot" stands on the map beside the list; an open post or Moment window is drawn over it, so the
        // window's own controls along its bottom keep their touches.
        parts.mapExtras(this, Modifier.align(Alignment.BottomStart).padding(start = beside + 16.dp, bottom = 16.dp))
        parts.postWindow(this, if (open) rest else aside.tab)
        if (!open) {
            val back = { onHeight(ReinventedHeight.Middle) }
            ReinventedAwayTab(aside.side, reinventedLineCount(line), lineDim, back, Modifier.align(aside.align).offset(y = aside.tab.top))
        }
        parts.header(Modifier.width(REINVENTED_PANEL + PANEL_GAP).onSizeChanged { headerPx = it.height })
        val addTop = full - bottomInset - Spacing.s4 - ADD_SIZE
        parts.add(Modifier.align(Alignment.BottomEnd).navigationBarsPadding().reinventedBesideRail(header, addTop))
        overMap(header, beside)
        // PHASE-6 N: the Filters card at the right, under the top line and left of the rail, while it is in.
        if (filters.open.value) ReinventedWideFiltersCard(filters, DpRect(0.dp, header + 8.dp, width, room.bottom)) { card = it }
    }
}

/** PHASE-6 N: where the list window goes when put away at the right ([right]) or the left, and where its tab stays. */
private class AwaySide(
    right: Boolean,
    room: ReinventedWindowRoom,
    rest: DpRect,
) {
    val side = if (right) ReinventedSide.Right else ReinventedSide.Left
    val align = if (right) Alignment.TopEnd else Alignment.TopStart

    /** Where the window's left goes: wholly past the edge, its shadow too. */
    private val past = if (right) room.width + AWAY_PAST else -(room.window + AWAY_PAST)

    /** How far it slides from where it is drawn ([from], its left) to be off the screen. */
    fun gone(from: Dp): Dp = past - from

    /**
     * The tab's top: level with the middle of where the window rested, so at the right it stays clear of the rail's round
     * buttons; never under the top line, and clear of + at the bottom.
     */
    private val tabTop =
        minOf(
            maxOf((rest.top + rest.bottom) / 2 - EDGE_TAB_HIGH / 2, room.top + RAIL_CLEAR),
            maxOf(room.bottom - EDGE_TAB_HIGH - ADD_CLEAR, room.top),
        )

    /** The map left uncovered (all but the tab's strip), and the tab, for a post's window to keep clear of. */
    val uncovered = if (right) DpRect(0.dp, 0.dp, room.width - EDGE_TAB, room.full) else DpRect(EDGE_TAB, 0.dp, room.width, room.full)
    val tab =
        if (right) {
            DpRect(room.width - EDGE_TAB, tabTop, room.width, tabTop + EDGE_TAB_HIGH)
        } else {
            DpRect(0.dp, tabTop, EDGE_TAB, tabTop + EDGE_TAB_HIGH)
        }
}

/** How far past the edge a window put away goes; how far down the rail's round buttons reach; + and its gap. */
private val AWAY_PAST = 24.dp
private val RAIL_CLEAR = 224.dp
private val ADD_CLEAR = 70.dp

/** The list window's header: its line ("23 here · Live"), what goes at its end, and [handle] (moving the window). */
@Composable
private fun WindowHeader(
    line: String,
    lineDim: Boolean,
    handle: Modifier,
    panelEnd: @Composable RowScope.() -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(WINDOW_HEADER)
                .then(handle)
                .padding(start = 16.dp, end = 8.dp)
                .testTag("reinventedPulse.panel.header"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            line,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).alpha(if (lineDim) 0.5f else 1f).testTag("reinventedPulse.sheet.line"),
        )
        panelEnd()
    }
}
