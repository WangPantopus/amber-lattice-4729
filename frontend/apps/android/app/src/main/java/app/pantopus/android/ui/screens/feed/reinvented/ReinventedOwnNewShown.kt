package app.pantopus.android.ui.screens.feed.reinvented

import android.os.SystemClock
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.withResumed
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** What Pulse shows of the person's own new post or Moment: its line, and its row while it stands out. */
@Stable
internal class ReinventedOwnNewShown {
    var line by mutableStateOf<String?>(null)

    /** The key of the row that stands out; null once its few seconds are over. */
    var row by mutableStateOf<String?>(null)
}

/**
 * The person's own new post or Moment, once Pulse is in front of them again (the founder, 2026-12-21; the composer most
 * often still covers it when the post is up): [onShow] brings its list up, from its top, one line says where it went, and
 * its row stands out for about 4 seconds from when it is there.
 */
@Composable
internal fun rememberOwnNewShown(
    viewModel: ReinventedPulseViewModel,
    followModel: ReinventedFollowViewModel,
    onShow: () -> Unit,
): ReinventedOwnNewShown {
    val shown = remember { ReinventedOwnNewShown() }
    val new by viewModel.own.new.collectAsStateWithLifecycle()
    val show by rememberUpdatedState(onShow)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(new?.id) {
        val own = new?.takeIf { it.waits } ?: return@LaunchedEffect
        lifecycle.withResumed { }
        if (!own.said) {
            viewModel.own.said(own.id)
            shown.line = own.line
            show()
        }
        val row = if (own.isMoment) momentRowKey(own.id) else postRowKey(own.id)
        // Its list may still be on its way; a row that never comes (an older server) isn't said to have shown.
        val came =
            withTimeoutOrNull(ROW_COMES_MS) {
                combine(viewModel.state, followModel.state) { whole, small -> (whole.items + small.list.items).any { it.rowKey == row } }
                    .first { it }
            } == true
        viewModel.own.shown(own.id, SystemClock.elapsedRealtime().takeIf { came })
        if (!came) return@LaunchedEffect
        try {
            shown.row = row
            delay(STANDS_OUT_MS)
        } finally {
            // Also when the list was asked for as it is meanwhile (pulled down): the row goes plain with it.
            if (shown.row == row) shown.row = null
        }
    }
    return shown
}

/** The person's own new row for its first seconds: a line around it, then it fades. */
@Composable
internal fun Modifier.standsOut(
    on: Boolean,
    shape: Shape,
): Modifier {
    val strength by animateFloatAsState(if (on) 1f else 0f, tween(FADE_MS), label = "ownNew")
    return if (strength > 0f) border(3.dp, PantopusColors.primary600.copy(alpha = strength), shape) else this
}

private const val ROW_COMES_MS = 30_000L
private const val STANDS_OUT_MS = 4_000L
private const val FADE_MS = 400
