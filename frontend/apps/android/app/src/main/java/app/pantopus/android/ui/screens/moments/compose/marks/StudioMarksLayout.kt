package app.pantopus.android.ui.screens.moments.compose.marks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import app.pantopus.android.ui.theme.Spacing

/** On a short window the tools scroll within their half of the available space so the canvas stays reachable. */
@Composable
internal fun StudioMarksBox(
    placed: Boolean,
    topControls: Dp,
    modifier: Modifier,
    editing: MomentMarksEditing,
    photo: List<Int>,
    lift: SubjectLift?,
    content: @Composable BoxScope.(Dp) -> Unit,
) {
    if (!placed) {
        Box(modifier) { content(Dp.Unspecified) }
        return
    }
    BoxWithConstraints(modifier) {
        val bars =
            with(LocalDensity.current) {
                (WindowInsets.statusBars.getTop(this) + WindowInsets.navigationBars.getBottom(this)).toDp()
            }
        val available = maxHeight - bars - topControls - Spacing.s6 - Spacing.s3
        StudioMarksToolSpace((available / 2).coerceAtLeast(0.dp), editing, photo, lift, content)
    }
}

@Composable
internal fun Modifier.studioToolScroll(limit: Dp): Modifier =
    if (limit.isSpecified) heightIn(max = limit).verticalScroll(rememberScrollState()) else this

@Composable
internal fun Modifier.aboveMarksKeyboard(limit: Dp): Modifier {
    val density = LocalDensity.current
    val keyboard = (WindowInsets.ime.getBottom(density) - WindowInsets.navigationBars.getBottom(density)).coerceAtLeast(0)
    val inset = with(density) { keyboard.toDp() }
    val remaining = if (limit.isSpecified) (limit - inset).coerceAtLeast(0.dp) else limit
    return padding(bottom = inset).studioToolScroll(remaining)
}

/** Measure the expanded Text controls before laying out the Studio canvas, regardless of the visible tool or IME. */
@Composable
private fun StudioMarksToolSpace(
    limit: Dp,
    editing: MomentMarksEditing,
    photo: List<Int>,
    lift: SubjectLift?,
    content: @Composable BoxScope.(Dp) -> Unit,
) {
    val expanded = remember { editing.copy(typing = false, dropping = false) }
    SubcomposeLayout(Modifier.fillMaxSize()) { bounds ->
        val tools =
            subcompose("tools") {
                TextTools(
                    expanded,
                    onEdit = {},
                    modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4),
                    studio = true,
                    photo = photo,
                    lift = lift,
                    measuring = true,
                )
            }.single().measure(bounds.copy(minHeight = 0))
        val height = tools.height.coerceAtMost(limit.roundToPx())
        val picture = subcompose("editor") { Box(Modifier.fillMaxSize()) { content(height.toDp()) } }.single().measure(bounds)
        // The reference controls are only measured. The editor draws its interactive controls over this canvas.
        layout(picture.width, picture.height) { picture.place(0, 0) }
    }
}
