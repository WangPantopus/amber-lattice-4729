package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayPaidRoutesDto
import app.pantopus.android.data.api.models.crewday.CrewDayStepDto
import app.pantopus.android.data.api.models.crewday.CrewDayWhoSeesDto
import app.pantopus.android.ui.components.KeyboardResizeEffect
import app.pantopus.android.ui.components.actionAccent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

// Larger pieces several Crew Day pages are put together from.

internal const val STACK_TEXT = 1.3f
private val BAR_WIDTH = 640.dp

/** A second tap meant for "Send" never lands on a bar that has just come back. */
private const val SETTLE_MS = 500L

/** Somebody types: the target is there from the first moment the keyboard comes, and the rest until it has left. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun crewDayTyping(): Boolean {
    val density = LocalDensity.current
    return WindowInsets.ime.getBottom(density) > 0 || WindowInsets.imeAnimationTarget.getBottom(density) > 0
}

/**
 * The one step a page is about, kept at its foot over whatever scrolls, at 48 dp or taller. It can pay, and a tap outside a
 * text box counts at once: so it isn't there while somebody types, nor while it is [away] (words not sent yet), and comes
 * back a moment after the keyboard is all gone. Until then only the keyboard's own room stays here.
 */
@Composable
fun CrewDayBottomBar(
    modifier: Modifier = Modifier,
    away: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    // The tab bar under the page already clears the phone's own bar, and hides behind the keyboard: only the rest counts.
    val density = LocalDensity.current
    val window = LocalView.current.rootView
    var below by remember { mutableStateOf(0.dp) }
    val hidden = crewDayTyping() || away
    var settled by remember { mutableStateOf(!hidden) }
    LaunchedEffect(hidden) {
        if (!hidden) delay(SETTLE_MS)
        settled = !hidden
    }
    KeyboardResizeEffect()
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .onGloballyPositioned { at ->
                    below = with(density) { (window.height - at.boundsInWindow().bottom).coerceAtLeast(0f).toDp() }
                }.background(PantopusColors.appSurface)
                .consumeWindowInsets(PaddingValues(bottom = below))
                .navigationBarsPadding()
                .imePadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (hidden || !settled) return@Column
        HorizontalDivider(color = PantopusColors.appBorder)
        Column(
            modifier = Modifier.widthIn(max = BAR_WIDTH).fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            content = content,
        )
    }
}

/** Two steps of the same weight beside each other, or one under the other once the text is large. */
@Composable
fun CrewDayPair(
    first: @Composable (Modifier) -> Unit,
    second: @Composable (Modifier) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (LocalDensity.current.fontScale >= STACK_TEXT) {
        Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            first(Modifier)
            second(Modifier)
        }
    } else {
        Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            first(Modifier.weight(1f))
            second(Modifier.weight(1f))
        }
    }
}

/** A line that leads somewhere: an icon, what it is, a word about it, and the arrow. */
@Composable
fun CrewDayLinkRow(
    icon: PantopusIcon,
    title: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    detail: String? = null,
    tint: Color = actionAccent(),
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .semantics(mergeDescendants = true) {}
                .padding(vertical = Spacing.s2),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon, null, size = 22.dp, tint = tint)
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = semibold, color = PantopusColors.appText)
            detail?.let { CrewDayQuiet(it) }
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** A word to be careful, in the page's flow. */
@Composable
fun CrewDayCaution(
    text: String,
    modifier: Modifier = Modifier,
    icon: PantopusIcon = PantopusIcon.TriangleAlert,
) = CrewDayIconLine(
    icon,
    text,
    modifier =
        modifier
            .fillMaxWidth()
            .crewDayBox(PantopusColors.warningBg)
            .padding(Spacing.s3),
    style = PantopusTextStyle.small,
    color = PantopusColors.appText,
    tint = PantopusColors.warning,
)

private fun Modifier.crewDayBox(color: Color): Modifier = clip(RoundedCornerShape(Radii.lg)).background(color)

/** New paid visits are paused for now: the server's own words. What is booked goes on. */
@Composable
fun CrewDayPaused(paid: CrewDayPaidRoutesDto?) {
    if (paid == null || paid.open || paid.text.isNullOrBlank()) return
    CrewDayStateCard("neutral", paid.text, null, Modifier.testTag("crewDay.paused"), icon = PantopusIcon.PauseCircle)
}

/** Steps one under the other: done, now, still to come, or gone wrong. Each is read out whole, with where it stands. */
@Composable
fun CrewDayTimeline(
    title: String,
    steps: List<CrewDayStepDto>?,
    modifier: Modifier = Modifier,
) {
    if (steps.isNullOrEmpty()) return
    CrewDayCard(modifier = modifier.testTag("crewDay.steps"), title = title) {
        Column {
            steps.forEachIndexed { at, step -> TimelineStep(step, last = at == steps.lastIndex) }
        }
    }
}

private val DOT = 22.dp

@Composable
private fun TimelineStep(
    step: CrewDayStepDto,
    last: Boolean,
) {
    val said =
        when (step.state) {
            "done" -> "Done"
            "now" -> "Now"
            "failed" -> "Didn't work"
            else -> "Still to come"
        }
    val quiet = step.state == "next"
    Row(
        modifier =
            Modifier.fillMaxWidth().height(IntrinsicSize.Min).clearAndSetSemantics {
                contentDescription = listOfNotNull(said, step.title, step.text).joinToString(". ")
            },
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Dot(step.state)
            if (!last) {
                val line = if (step.state == "done") PantopusColors.success else PantopusColors.appBorderStrong
                Box(Modifier.width(2.dp).weight(1f).background(line))
            }
        }
        Column(modifier = Modifier.weight(1f).padding(bottom = if (last) Spacing.s0 else Spacing.s4)) {
            Text(step.title, style = smallBold, color = if (quiet) PantopusColors.appTextStrong else PantopusColors.appText)
            step.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        }
    }
}

@Composable
private fun Dot(state: String) {
    val fill =
        when (state) {
            "done" -> PantopusColors.success
            "failed" -> PantopusColors.error
            else -> PantopusColors.appSurface
        }
    val edge =
        when (state) {
            "next" -> PantopusColors.appBorderStrong
            "now" -> actionAccent()
            else -> fill
        }
    Box(
        modifier = Modifier.size(DOT).clip(CircleShape).background(fill).border(2.dp, edge, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        when (state) {
            "done" -> PantopusIconImage(PantopusIcon.Check, null, size = 14.dp, tint = PantopusColors.appTextInverse)
            "failed" -> PantopusIconImage(PantopusIcon.X, null, size = 14.dp, tint = PantopusColors.appTextInverse)
            "now" -> Box(Modifier.size(8.dp).clip(CircleShape).background(edge))
        }
    }
}

/** Who sees the address and the access instructions, and from when, in the server's words. */
@Composable
fun CrewDayWhoSees(
    lines: List<CrewDayWhoSeesDto>?,
    modifier: Modifier = Modifier,
) {
    if (lines.isNullOrEmpty()) return
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        lines.forEach { line ->
            val icon =
                when (line.key) {
                    "address" -> PantopusIcon.MapPin
                    "access" -> PantopusIcon.KeyRound
                    "after" -> PantopusIcon.Trash2
                    "neighbors" -> PantopusIcon.EyeOff
                    else -> PantopusIcon.Info
                }
            CrewDayIconLine(icon, line.text, style = PantopusTextStyle.small)
        }
    }
}
