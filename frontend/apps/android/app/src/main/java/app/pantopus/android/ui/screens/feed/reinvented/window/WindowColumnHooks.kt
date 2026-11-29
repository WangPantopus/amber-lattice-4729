package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.staticCompositionLocalOf

/*
 * PHASE-6 section 8, piece O, part 3: what today's viewer reads from a Moment's window in the new Pulse
 * ([ReinventedWindowColumn] beside it), by its GO'd lines in `MomentsViewerScreen.kt`.
 */

/** What the window's viewer reads from its column (today's `MomentsViewerScreen`, by its GO'd lines). */
class WindowColumnHooks {
    /** Counts the column's More taps: each opens the viewer's own menu. */
    val more = mutableIntStateOf(0)
}

/**
 * Given only around the viewer inside the new Pulse's window that draws a column: the viewer's private reply band steps
 * aside for others' Moments (the column has it) and the column's More opens its menu. Null everywhere else.
 */
val LocalWindowColumn = staticCompositionLocalOf<WindowColumnHooks?> { null }
