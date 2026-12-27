@file:OptIn(ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The list in Pulse's sheet raises it (the founder, 2026-12-21: people swiped up and never got to the list). At half, a
 * drag up that starts anywhere on the list lifts the sheet with the finger, and once the sheet is up the same drag goes on
 * scrolling the list, so the row under the finger stays under it. Letting go settles as the header does: the nearest rest,
 * or where a fling points. The same drag may bring the sheet back down to where it found it and no further: a pull at the
 * list's top refreshes, and the header lowers the sheet.
 *
 * Only Pulse's sheet has one. Where [LocalReinventedSheetRaise] is null (the business map, a wide window's panel) the
 * sheet moves by its header alone.
 */
@Stable
internal class ReinventedSheetRaise(
    private val sheet: AnchoredDraggableState<ReinventedHeight>,
    private val scope: CoroutineScope,
) : NestedScrollConnection {
    /** A finger is on the sheet. */
    var touched by mutableStateOf(false)
        private set

    /** The sheet is open, and not on its way down (Back, a tap that shows the map). */
    val staysOpen: Boolean get() = sheet.targetValue == ReinventedHeight.List

    /** How far the list drawn may still go up before its last row leaves empty space under it; the list sets it. */
    var room: () -> Float = { Float.POSITIVE_INFINITY }

    /**
     * Hears the rest a drag ended at when it is the one the sheet last stood at. The sheet itself reports only another one,
     * and a glide the finger stopped (Back) had already set the screen's own.
     */
    var stood: (ReinventedHeight) -> Unit = {}

    private var hold: Hold? = null
    private var idle: Job? = null

    /** The rest the sheet is settling at was chosen on the list, not on the header. */
    private var byList = false

    /** Whether the list chose the rest just reported; asked once. */
    fun choseIt(): Boolean = byList.also { byList = false }

    /** One drag that has lifted the sheet, from [floor], where it found it. */
    private class Hold(
        val floor: Float,
    ) {
        /** How far the list has scrolled since the sheet was all the way up: it gives that back before the sheet comes down. */
        var scrolled = 0f

        /** The speed it was let go at. */
        val released = CompletableDeferred<Float>()
    }

    override fun onPreScroll(
        available: Offset,
        source: NestedScrollSource,
    ): Offset {
        val y = available.y
        val taken =
            when {
                // A fling is the list's own.
                source != NestedScrollSource.UserInput -> pastEnd(y)
                y < 0f -> drag(y).let { it + pastEnd(y - it) }
                else -> drag(y - minOf(y, hold?.scrolled ?: 0f))
            }
        return Offset(0f, taken)
    }

    override fun onPostScroll(
        consumed: Offset,
        available: Offset,
        source: NestedScrollSource,
    ): Offset {
        val held = hold?.takeIf { source == NestedScrollSource.UserInput } ?: return Offset.Zero
        held.scrolled = (held.scrolled - consumed.y).coerceAtLeast(0f)
        // The list had less to give back than it scrolled (its rows changed): the rest is the sheet's.
        return if (available.y > 0f) Offset(0f, drag(available.y)) else Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity = Velocity(0f, letGo(available.y))

    /** Moves the sheet with the finger by [y] pixels (up is below zero) as far as this drag may take it; what it moved. */
    fun drag(y: Float): Float {
        val now = sheet.offset
        val top = sheet.anchors.minAnchor()
        if (now.isNaN() || top.isNaN()) return 0f
        val lift = now - top
        val by =
            when {
                y < 0f && lift > AT_REST_PX -> maxOf(y, -lift)
                y > 0f -> minOf(y, (hold?.floor ?: now) - now).coerceAtLeast(0f)
                else -> 0f
            }
        if (by == 0f) return 0f
        grab()
        if (!touched) settleSoon()
        return sheet.dispatchRawDelta(by)
    }

    /** The finger left at [velocity] pixels a second: the sheet settles. Returns the speed it took; a list keeps the rest. */
    fun letGo(velocity: Float): Float {
        val held = hold ?: return 0f
        hold = null
        val now = sheet.offset
        // All the way up, or back where it was found: it rests there and the fling is the list's.
        val rests = now - sheet.anchors.minAnchor() <= AT_REST_PX || held.floor - now <= AT_REST_PX
        val speed = if (rests) 0f else velocity
        held.released.complete(speed)
        return speed
    }

    /** Whether a finger is on the sheet, from the sheet's own touches: a list taken away under one never says it let go. */
    fun touch(down: Boolean) {
        touched = down
        if (!down) settleSoon()
    }

    /**
     * The drag has the sheet until it lets go: a glide under way stops, and rests laid out again meanwhile (today's tab bar
     * slides away and the box grows) never snap it to one under the finger. It always settles, also where it is already at
     * a rest: only that reports the rest to the screen.
     */
    private fun grab() {
        if (hold != null) return
        val before = sheet.settledValue
        val mine = Hold(floor = sheet.anchors.positionOf(before))
        hold = mine
        byList = true
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                sheet.anchoredDrag(MutatePriority.UserInput) { mine.released.await() }
                sheet.settle(mine.released.await())
                if (sheet.settledValue == before) {
                    stood(before)
                    byList = false
                }
            } finally {
                // The header took it over.
                if (hold === mine) hold = null
            }
        }
    }

    /** Lifted with no finger to let it go (a mouse wheel, a screen reader's scroll): it settles once nothing moves it. */
    private fun settleSoon() {
        if (hold == null) return
        idle?.cancel()
        idle =
            scope.launch {
                delay(IDLE_MS)
                if (!touched) letGo(0f)
            }
    }

    /** The part of a scroll by [y] that would only show empty space under the last row. */
    private fun pastEnd(y: Float): Float = if (y < 0f) minOf(0f, y + room()) else 0f

    private companion object {
        /** Nearer than this to a rest is at it. */
        const val AT_REST_PX = 0.5f
        const val IDLE_MS = 120L
    }
}

/** What lifts the sheet a list is drawn in; null where the sheet moves by its header alone. */
internal val LocalReinventedSheetRaise = staticCompositionLocalOf<ReinventedSheetRaise?> { null }

/** How much of the sheet lies below the screen while it rests at half: a list drawn there scrolls that much further. */
internal val LocalReinventedSheetBelow = staticCompositionLocalOf { 0.dp }

@Composable
internal fun rememberReinventedSheetRaise(sheet: AnchoredDraggableState<ReinventedHeight>): ReinventedSheetRaise {
    val scope = rememberCoroutineScope()
    return remember(sheet, scope) { ReinventedSheetRaise(sheet, scope) }
}

/** On a list in the sheet, inside its pull to refresh (so a pull that is out goes back in first): its drags lift the sheet. */
@Composable
internal fun Modifier.raisesReinventedSheet(): Modifier {
    val raise = LocalReinventedSheetRaise.current ?: return this
    return nestedScroll(raise)
}

/** Tells [onTouch] when a finger comes down anywhere on it and when the last one has left. Takes no touch. */
@Composable
internal fun Modifier.tellsTouches(onTouch: (Boolean) -> Unit): Modifier {
    val tell by rememberUpdatedState(onTouch)
    return pointerInput(Unit) {
        var touched = false
        awaitPointerEventScope {
            while (true) {
                val down = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }
                if (down != touched) {
                    touched = down
                    tell(down)
                }
            }
        }
    }
}

/** On the space a list is drawn in: where nothing scrolls (it is loading, or has nothing to show) a drag lifts the sheet too. */
@Composable
internal fun Modifier.liftsWhereNothingScrolls(raise: ReinventedSheetRaise): Modifier =
    draggable(
        state = rememberDraggableState { raise.drag(it) },
        orientation = Orientation.Vertical,
        onDragStopped = { velocity -> raise.letGo(velocity) },
    )

/** What lies under a list drawn in the sheet: nothing once the sheet is open, and in a panel. */
@Composable
internal fun reinventedBelow(open: Boolean): Dp = if (open) 0.dp else LocalReinventedSheetBelow.current
