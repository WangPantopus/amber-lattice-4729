package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayPaidRoutesDto
import app.pantopus.android.ui.components.actionAccent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// Larger pieces several Crew Day pages are put together from.

private const val STACK_TEXT = 1.3f
private val BAR_WIDTH = 640.dp

/** The one step a page is about, kept at its foot over whatever scrolls: at 48 dp or taller, above the keyboard. */
@Composable
fun CrewDayBottomBar(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    // The tab bar under the page already clears the phone's own bar, and hides behind the keyboard: only the rest counts.
    val density = LocalDensity.current
    val window = LocalView.current.rootView
    var below by remember { mutableStateOf(0.dp) }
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
