@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.content.Context
import android.content.SharedPreferences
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors

/*
 * PHASE-6 M on Android's wide window (the founder, 2026-11-28: "floating list view of the post can be moved around on top
 * of the map"): the list is a window over the whole map, moved anywhere by its header and let go where the person wants
 * it; its height is set by a small handle at its bottom. Where it was left (and how tall) is kept on this device, upright
 * and sideways apart. Only the header moves it: scrolling inside it never does.
 */

/** Where the list window stands, in dp from its home (the left, under the top line), and the height taken off its full. */
internal class ReinventedWindowPlace(
    private val prefs: SharedPreferences,
    private val key: String,
) {
    var x by mutableFloatStateOf(prefs.getFloat("$key.x", 0f))
    var y by mutableFloatStateOf(prefs.getFloat("$key.y", 0f))
    var cut by mutableFloatStateOf(prefs.getFloat("$key.cut", 0f))

    /** Bumped each time the window is let go: the list asks again for the map's uncovered part then. */
    var rested by mutableIntStateOf(0)
        private set

    fun keep() {
        prefs.edit().putFloat("$key.x", x).putFloat("$key.y", y).putFloat("$key.cut", cut).apply()
        rested += 1
    }

    /** Home again (a double tap on the header). */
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

/** Where the window may stand: [width] and [full] the map's box, [top] home's top, [bottom] the lowest its bottom may go. */
internal class ReinventedWindowRoom(
    val width: Dp,
    val full: Dp,
    val top: Dp,
    val bottom: Dp,
    val window: Dp,
    val right: Dp,
)

/**
 * Where the window stands (left, top, in dp): kept on the screen (its header always; at least [WINDOW_KEPT] of it in view)
 * and, once let go ([settle]), against an edge it was brought within [WINDOW_SNAP] of, [WINDOW_MARGIN] from it (the rail's
 * side counts the rail). Reads only: [hold] writes it.
 */
internal fun ReinventedWindowPlace.stand(
    room: ReinventedWindowRoom,
    height: Dp,
    settle: Boolean,
): Pair<Float, Float> {
    var left = (WINDOW_MARGIN.value + x).coerceIn(WINDOW_KEPT.value - room.window.value, room.width.value - WINDOW_KEPT.value)
    var top = (room.top.value + y).coerceIn(room.top.value, room.bottom.value - WINDOW_HEADER.value)
    if (settle) {
        val rightEdge = room.right.value
        if (left < WINDOW_SNAP.value) left = WINDOW_MARGIN.value
        if (left + room.window.value > rightEdge - WINDOW_SNAP.value) left = rightEdge - WINDOW_MARGIN.value - room.window.value
        if (top < room.top.value + WINDOW_SNAP.value) top = room.top.value
        if (top + height.value > room.bottom.value - WINDOW_SNAP.value) {
            top = (room.bottom.value - height.value).coerceAtLeast(room.top.value)
        }
    }
    return left to top
}

/** Writes where [stand] says the window stands. */
internal fun ReinventedWindowPlace.hold(
    room: ReinventedWindowRoom,
    height: Dp,
    settle: Boolean,
) {
    val (left, top) = stand(room, height, settle)
    x = left - WINDOW_MARGIN.value
    y = top - room.top.value
}

/** The header's gestures: a drag moves the window, a double tap sends it home; [onLetGo] once a drag ends. */
internal fun Modifier.reinventedWindowHandle(
    place: ReinventedWindowPlace,
    density: Float,
    onMove: () -> Unit,
    onLetGo: () -> Unit,
): Modifier =
    pointerInput(place) {
        detectDragGestures(onDragEnd = onLetGo, onDragCancel = onLetGo) { change, amount ->
            change.consume()
            place.x += amount.x / density
            place.y += amount.y / density
            onMove()
        }
    }.pointerInput(place) { detectTapGestures(onDoubleTap = { place.home() }) }

/** The small handle at the window's bottom: drag it up for a shorter window, down for a taller one. */
@Composable
internal fun ReinventedWindowHeightHandle(
    place: ReinventedWindowPlace,
    most: Dp,
    onLetGo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current.density
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .fillMaxWidth()
                .height(WINDOW_HEADER - 4.dp)
                .pointerInput(place) {
                    detectVerticalDragGestures(onDragEnd = onLetGo, onDragCancel = onLetGo) { change, dy ->
                        change.consume()
                        place.cut = (place.cut - dy / density).coerceIn(0f, most.value)
                    }
                }.semantics { contentDescription = "Make the list taller or shorter" }
                .testTag("reinventedPulse.panel.height"),
    ) {
        Box(Modifier.size(width = 36.dp, height = 4.dp).background(PantopusColors.appBorder, RoundedCornerShape(2.dp)))
    }
}

/** The window's width: narrower on an upright tablet under 800 dp wide. */
internal fun reinventedWindowWidth(width: Dp): Dp = if (width < 800.dp) 340.dp else REINVENTED_PANEL

/** Its margin to an edge, how close to one it settles there, how much of it stays in view, its header's height. */
internal val WINDOW_MARGIN = 12.dp
private val WINDOW_SNAP = 24.dp
private val WINDOW_KEPT = 120.dp
internal val WINDOW_HEADER = 48.dp

/** The shortest the window gets: its header and about three rows. */
internal val WINDOW_SHORTEST = 280.dp

private const val WINDOW_PREFS = "pantopus_pulse_window"
