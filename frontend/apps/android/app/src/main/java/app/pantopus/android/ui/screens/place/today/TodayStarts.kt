@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/** One of the four links under Today's Ask bar. Its name is two words. */
class TodayStart(
    val key: String,
    val icon: PantopusIcon,
    val label: String,
    /** Not known yet whether it is for this person: its room is kept, so nothing under it moves. */
    val waiting: Boolean = false,
    val onOpen: () -> Unit,
)

/** How the links lie. */
private enum class StartsFit {
    /** One row, the icon beside the words. */
    Line,

    /** One row, the icon over the words, one word a line. */
    Stacked,

    /** Two rows of two. */
    Pairs,

    /** One a line. */
    List,
}

/**
 * Buy, sell, hire and find work, one tap from Today (founder, 2026-12-27): short links right under the Ask bar, each to a
 * page that was there. One row on a phone, two by two where larger text needs it, one a line at the largest sizes.
 */
@Composable
fun TodayStarts(
    starts: List<TodayStart>,
    modifier: Modifier = Modifier,
) {
    if (starts.isEmpty()) return
    BoxWithConstraints(modifier = modifier.fillMaxWidth().testTag("today.starts")) {
        val fit = startsFit(starts.size, maxWidth)
        val across =
            when (fit) {
                StartsFit.Line, StartsFit.Stacked -> starts.size
                StartsFit.Pairs -> 2
                StartsFit.List -> 1
            }
        Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
            starts.chunked(across).forEach { row ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                    row.forEach { start -> StartLink(start, fit == StartsFit.Stacked, Modifier.weight(1f).fillMaxHeight()) }
                    // Three of them, two by two: the last one is as wide as the others.
                    repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun StartLink(
    start: TodayStart,
    stacked: Boolean,
    modifier: Modifier,
) {
    if (start.waiting) {
        StartWords(start, stacked, modifier.clearAndSetSemantics {}, drawn = false)
        return
    }
    val shape = RoundedCornerShape(Radii.lg)
    StartWords(
        start,
        stacked,
        modifier
            .clip(shape)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, shape)
            .clickable(role = Role.Button, onClick = start.onOpen)
            .testTag("today.start.${start.key}")
            .semantics { contentDescription = start.label },
        drawn = true,
    )
}

@Composable
private fun StartWords(
    start: TodayStart,
    stacked: Boolean,
    modifier: Modifier,
    drawn: Boolean,
) {
    val words =
        @Composable { text: String ->
            Text(
                text,
                color = if (drawn) PantopusColors.appText else androidx.compose.ui.graphics.Color.Transparent,
                style = startStyle,
                textAlign = TextAlign.Center,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    val icon =
        @Composable { if (drawn) PantopusIconImage(start.icon, null, size = ICON, strokeWidth = 2f, tint = PantopusColors.primary600) }
    val inside = modifier.heightIn(min = 48.dp).padding(horizontal = if (stacked) 2.dp else SIDE, vertical = 8.dp)
    if (stacked) {
        Column(inside, Arrangement.spacedBy(3.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            icon()
            words(start.label.replace(' ', '\n'))
        }
    } else {
        Row(inside, Arrangement.spacedBy(INNER, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            icon()
            words(start.label)
        }
    }
}

private val GAP = 6.dp
private val ICON = 17.dp
private val INNER = 6.dp
private val SIDE = 8.dp
private val startStyle = TextStyle(fontSize = 12.5.sp, lineHeight = 15.sp, fontWeight = FontWeight.SemiBold)

/** The first way to lie in which no word breaks, by the widest name there is. */
@Composable
private fun startsFit(
    count: Int,
    width: Dp,
): StartsFit {
    if (largestText) return StartsFit.List
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val base = LocalTextStyle.current
    return remember(count, width, density, base) {
        val wide = { text: String ->
            with(density) { measurer.measure(text, base.merge(startStyle), softWrap = false, maxLines = 1).size.width.toDp() } + 3.dp
        }
        val line = wide("Sell something") + ICON + INNER + SIDE * 2
        val stacked = wide("something") + 4.dp
        val holds = { each: Dp, across: Int -> each * across + GAP * (across - 1) <= width }
        when {
            holds(line, count) -> StartsFit.Line
            holds(stacked, count) -> StartsFit.Stacked
            holds(line, 2) -> StartsFit.Pairs
            else -> StartsFit.List
        }
    }
}
