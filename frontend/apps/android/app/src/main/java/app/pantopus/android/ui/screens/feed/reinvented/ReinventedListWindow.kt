@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.animation.core.calculateTargetValue
import androidx.compose.animation.core.exponentialDecay
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import kotlin.math.abs

/*
 * PHASE-6 M on Android's wide window (the founder, 2026-11-28: "floating list view of the post can be moved around on top
 * of the map"): the list is a window over the whole map, moved anywhere by its header and let go where the person wants
 * it; it stays wholly on the screen and takes the height it wants as far as the room under it allows. Its height is set by
 * a small handle at its bottom. Where it was left (and how tall) is kept on this device, upright and sideways apart. Only
 * the header moves it: scrolling inside it never does. While a finger moves it (or its height) the list is not laid out
 * again, and the map keeps its middle where the window rests (PHASE-6 G): both follow once it is let go.
 */

/** Where the list window rests, in dp from its home (the left, under the top line), and the height taken off its full. */
internal class ReinventedWindowPlace(
    private val prefs: SharedPreferences,
    private val key: String,
) {
    var x by mutableFloatStateOf(prefs.getFloat("$key.x", 0f))
    var y by mutableFloatStateOf(prefs.getFloat("$key.y", 0f))
    var cut by mutableFloatStateOf(prefs.getFloat("$key.cut", 0f))

    /** While the header is dragged: how far the finger has carried the window from where it rests, in dp (not kept). */
    var moved by mutableStateOf(Offset.Zero)

    /** While the bottom handle is dragged: how much taller (below zero, shorter) it is drawn than at rest, in dp. */
    var stretched by mutableFloatStateOf(0f)

    /** PHASE-6 N: put away at the right edge (else the left), where its tab then stays. */
    var awayRight by mutableStateOf(prefs.getBoolean("$key.awayRight", false))

    /** Bumped each time the window is let go: the list asks again for the map's uncovered part then. */
    var rested by mutableIntStateOf(0)
        private set

    fun keep() {
        prefs.edit().putFloat("$key.x", x).putFloat("$key.y", y).putFloat("$key.cut", cut).putBoolean("$key.awayRight", awayRight).apply()
        rested += 1
    }

    /** Home again (a double tap on the header), at the height it has. */
    fun home() {
        x = 0f
        y = 0f
        keep()
    }
}

/** The list window's place for this orientation, kept on the device. */
@Composable
internal fun rememberReinventedWindowPlace(sideways: Boolean): ReinventedWindowPlace {
    val context = LocalContext.current
    val key = if (sideways) "wide" else "tall"
    return remember(key) { ReinventedWindowPlace(context.getSharedPreferences(WINDOW_PREFS, Context.MODE_PRIVATE), key) }
}

/**
 * Where the window may stand: [width] and [full] the map's box, [top] home's top (under the top line), [bottom] the lowest
 * its bottom may go, [window] its width, [right] the edge it settles against on the right (the rail's column).
 */
internal data class ReinventedWindowRoom(
    val width: Dp,
    val full: Dp,
    val top: Dp,
    val bottom: Dp,
    val window: Dp,
    val right: Dp,
) {
    /** From home's top to the bottom: its full height. */
    val tallest: Dp get() = (bottom - top).coerceAtLeast(0.dp)

    /** Its header and about three rows (or all the room there is). */
    val shortest: Dp get() = minOf(WINDOW_SHORTEST, tallest)

    /** Held on the screen: the whole window (its header never leaves), with room under it for its shortest height. */
    fun clamp(
        left: Dp,
        top: Dp,
    ): DpOffset =
        DpOffset(
            left.coerceIn(0.dp, (width - window).coerceAtLeast(0.dp)),
            top.coerceIn(this.top, (bottom - shortest).coerceAtLeast(this.top)),
        )

    /** The height of a window whose top is at [at]: what it [wanted], as far as the room under it allows. */
    fun height(
        wanted: Dp,
        at: Dp,
    ): Dp = minOf(wanted, maxOf(bottom - at, shortest))

    /**
     * Where a window let go at ([left], [top]) rests: on the screen, and against an edge it was dropped within [WINDOW_SNAP]
     * of, [WINDOW_MARGIN] off it (on the right the rail's column is the edge, so at rest it never covers the rail).
     */
    fun settle(
        left: Dp,
        top: Dp,
        wanted: Dp,
    ): DpOffset {
        val held = clamp(left, top)
        var x = held.x
        var y = held.y
        if (x < WINDOW_SNAP) x = WINDOW_MARGIN
        if (x + window > right - WINDOW_SNAP) x = maxOf(right - WINDOW_MARGIN - window, WINDOW_MARGIN)
        if (y - this.top < WINDOW_SNAP) y = this.top
        val fitted = height(wanted, y)
        if (y + fitted > bottom - WINDOW_SNAP) y = maxOf(bottom - fitted, this.top)
        return DpOffset(x, y)
    }
}

/** The height the person gave the window (full at first). */
internal fun ReinventedWindowPlace.wanted(room: ReinventedWindowRoom): Dp = (room.tallest - cut.dp).coerceIn(room.shortest, room.tallest)

/** Where the window rests: its kept place, held on the screen. */
internal fun ReinventedWindowPlace.rest(room: ReinventedWindowRoom): DpOffset = room.clamp(WINDOW_MARGIN + x.dp, room.top + y.dp)

/** Where it rests and how tall it is there. */
internal fun ReinventedWindowPlace.restRect(room: ReinventedWindowRoom): DpRect {
    val at = rest(room)
    return DpRect(at.x, at.y, at.x + room.window, at.y + room.height(wanted(room), at.y))
}

/** Where it is drawn: where it rests, or where the finger carries it (held on the screen). */
internal fun ReinventedWindowPlace.shown(room: ReinventedWindowRoom): DpOffset {
    val at = rest(room)
    return if (moved == Offset.Zero) at else room.clamp(at.x + moved.x.dp, at.y + moved.y.dp)
}

/** Fits the window below its header while carried and follows the bottom handle while resizing. */
internal fun ReinventedWindowPlace.shownHeight(room: ReinventedWindowRoom): Dp {
    if (moved != Offset.Zero) return room.height(wanted(room), shown(room).y)
    val at = restRect(room)
    if (stretched == 0f) return at.bottom - at.top
    return (at.bottom - at.top + stretched.dp).coerceIn(room.shortest, (room.bottom - at.top).coerceAtLeast(room.shortest))
}

/** Let go: it rests where the finger carried it (settled), [wanted] high, kept for this way up. */
internal fun ReinventedWindowPlace.letGo(
    room: ReinventedWindowRoom,
    wanted: Dp,
) {
    val at = rest(room)
    val settled = room.settle(at.x + moved.x.dp, at.y + moved.y.dp, wanted)
    x = (settled.x - WINDOW_MARGIN).value
    y = (settled.y - room.top).value
    cut = (room.tallest - wanted).value.coerceAtLeast(0f)
    moved = Offset.Zero
    stretched = 0f
    keep()
}

/** The bottom handle let go: the height it was pulled to (pulled to the bottom, it wants its full height again). */
private fun ReinventedWindowPlace.stretchEnd(room: ReinventedWindowRoom) {
    val top = rest(room).y
    val space = room.bottom - top
    var height = shownHeight(room)
    if (space - height < WINDOW_SNAP) height = room.tallest
    letGo(room, height)
}

/**
 * PHASE-6 N: flung toward a side edge at [speed] (dp per second), sideways and fast, so far that the fling would carry at
 * least half the window past that edge: that side (true: the right); else null, and it rests where it was let go.
 */
internal fun ReinventedWindowPlace.flungTo(
    room: ReinventedWindowRoom,
    speed: Float,
): Boolean? {
    if (abs(speed) < WINDOW_FLING || abs(moved.x) <= abs(moved.y)) return null
    val middle = rest(room).x + moved.x.dp + room.window / 2 + exponentialDecay<Float>().calculateTargetValue(0f, speed).dp
    return when {
        middle < 0.dp -> false
        middle > room.width -> true
        else -> null
    }
}

/**
 * The header's gestures: a drag carries the window (it rests where let go), a double tap sends it home, and a fling toward
 * a side edge puts it away there ([onFling], PHASE-6 N). Keyed on the room, so a drag always settles in the room the
 * window is drawn in.
 */
internal fun Modifier.reinventedWindowHandle(
    place: ReinventedWindowPlace,
    room: ReinventedWindowRoom,
    onFling: (right: Boolean) -> Unit = {},
): Modifier =
    pointerInput(place, room) {
        // The finger's own path in dp (the window stops at the screen's edges), for its speed when let go.
        val tracker = VelocityTracker()
        val end = { place.letGo(room, place.wanted(room)) }
        try {
            detectDragGestures(
                onDragStart = { tracker.resetTracking() },
                onDragEnd = {
                    // Flung away, it stays where the finger let it go (still carried) until the layout slides it off.
                    val side = place.flungTo(room, tracker.calculateVelocity().x)
                    if (side == null) end() else onFling(side)
                },
                onDragCancel = end,
            ) { change, amount ->
                change.consume()
                place.moved += Offset(amount.x.toDp().value, amount.y.toDp().value)
                tracker.addPosition(change.uptimeMillis, place.moved)
            }
        } finally {
            // Restarted mid-drag (the room changed under the finger): it rests where it was carried.
            if (place.moved != Offset.Zero) place.letGo(room, place.wanted(room))
        }
    }.pointerInput(place) { detectTapGestures(onDoubleTap = { place.home() }) }

/** The small handle at the window's bottom: drag it up for a shorter window, down for a taller one. */
@Composable
internal fun ReinventedWindowHeightHandle(
    place: ReinventedWindowPlace,
    room: ReinventedWindowRoom,
    modifier: Modifier = Modifier,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .fillMaxWidth()
                .height(WINDOW_FOOTER)
                .background(PantopusColors.appBg.copy(alpha = 0.96f))
                .pointerInput(place, room) {
                    val end = { place.stretchEnd(room) }
                    try {
                        detectVerticalDragGestures(onDragEnd = end, onDragCancel = end) { change, dy ->
                            change.consume()
                            place.stretched += dy.toDp().value
                        }
                    } finally {
                        if (place.stretched != 0f) place.stretchEnd(room)
                    }
                }.semantics { contentDescription = "Make the list taller or shorter" }
                .testTag("reinventedPulse.panel.height"),
    ) {
        Box(Modifier.size(width = 36.dp, height = 4.dp).background(PantopusColors.appBorder, RoundedCornerShape(2.dp)))
    }
}

/**
 * The window's width: 380 dp, 340 on an upright tablet under 800 dp wide; never past half the width (so an open
 * foldable's middle stays clear), and at least 240.
 */
internal fun reinventedWindowWidth(
    width: Dp,
    sideways: Boolean,
): Dp {
    val wanted = if (!sideways && width < 800.dp) 340.dp else REINVENTED_PANEL
    return minOf(wanted, width / 2 - WINDOW_MARGIN * 2).coerceAtLeast(240.dp)
}

/**
 * The map's open part beside a window resting at [window] on a [width] by [full] layout (PHASE-6 M: "on the map" counts
 * only what the window leaves uncovered): the largest of the four bands to its left, right, top and bottom.
 */
internal fun reinventedOpenBand(
    width: Dp,
    full: Dp,
    window: DpRect,
): DpRect {
    val bands =
        listOf(
            DpRect(0.dp, 0.dp, window.left, full),
            DpRect(window.right, 0.dp, width, full),
            DpRect(0.dp, 0.dp, width, window.top),
            DpRect(0.dp, window.bottom, width, full),
        ).filter { it.right > it.left && it.bottom > it.top }
    return bands.maxByOrNull { (it.right - it.left).value * (it.bottom - it.top).value } ?: DpRect(0.dp, 0.dp, width, full)
}

/** Its margin to an edge, how close to one it settles there, its header's height and its bottom handle's. */
internal val WINDOW_MARGIN = 12.dp
private val WINDOW_SNAP = 24.dp
internal val WINDOW_HEADER = 48.dp
internal val WINDOW_FOOTER = 44.dp

/** The shortest the window gets: its header and about three rows. */
internal val WINDOW_SHORTEST = 280.dp

/** The header's fling that may put the window away: at least this fast across, in dp per second. */
private const val WINDOW_FLING = 700f

private const val WINDOW_PREFS = "pantopus_pulse_window"
