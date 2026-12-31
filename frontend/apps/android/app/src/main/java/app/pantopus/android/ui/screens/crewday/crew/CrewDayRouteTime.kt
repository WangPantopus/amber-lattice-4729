package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayRouteDto
import app.pantopus.android.data.api.models.crewday.CrewDayRouteTimeDto
import app.pantopus.android.data.api.models.crewday.CrewDayTimeSpanDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private enum class SpanKind(
    val key: String,
    val words: String,
) {
    Stop("stop", "Stop"),
    Busy("busy", "Other job"),
    Free("free", "Unbooked"),
}

private fun CrewDayTimeSpanDto.look(): SpanKind? = SpanKind.entries.firstOrNull { it.key == kind }

/**
 * What nobody has booked on a route, and how the rest is used. The crew's own estimate, for the crew alone; the server works all
 * of it out, and sends nothing where nobody said how long a home takes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RouteTime(
    route: CrewDayRouteDto,
    /** Said when the day has routes on more than one date. */
    severalDates: Boolean,
) {
    val time = route.time?.takeIf { route.total > 0 && route.done < route.total } ?: return
    CrewDayCard(
        title = if (severalDates) "Unbooked time, ${route.dateText}" else "Unbooked time",
        modifier = Modifier.testTag("crewDay.routeTime"),
    ) {
        val short = time.shortText
        if (short != null) {
            CrewDayCaution(short, icon = PantopusIcon.Clock)
        } else {
            time.freeText?.let { CrewDayHeading(it, style = PantopusTextStyle.h2) }
        }
        Bar(time)
        FlowRow(
            modifier = Modifier.clearAndSetSemantics {},
            horizontalArrangement = Arrangement.spacedBy(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            SpanKind.entries.filter { kind -> time.spans.any { it.look() == kind } }.forEach { kind ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Box(Modifier.size(12.dp).drawnAs(kind))
                    CrewDayQuiet(kind.words)
                }
            }
        }
        CrewDayRows(
            listOfNotNull(
                time.cardsText?.let { CrewDayRowText("Cards held", it) },
                time.newHomesText?.let { CrewDayRowText("New homes", it) },
            ),
        )
        time.note?.let { CrewDayQuiet(it) }
    }
}

/** The route from its first to its last minute, drawn by minutes; read out as one sentence for each part. */
@Composable
private fun Bar(time: CrewDayRouteTimeDto) {
    val said =
        time.spans.joinToString(". ") { span ->
            "${span.label ?: span.look()?.words.orEmpty()}, from ${span.fromText.orEmpty()}, ${span.minutes} minutes"
        }
    Column(
        modifier = Modifier.clearAndSetSemantics { contentDescription = said },
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(modifier = Modifier.fillMaxWidth().height(36.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            time.spans.filter { it.minutes > 0 }.forEach { span ->
                Box(Modifier.weight(span.minutes.toFloat()).fillMaxHeight().drawnAs(span.look() ?: SpanKind.Free))
            }
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(time.fromText.orEmpty(), style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            Text(time.toText.orEmpty(), style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
    }
}

private fun Modifier.drawnAs(kind: SpanKind): Modifier {
    val shape = RoundedCornerShape(Radii.sm)
    val fill: Color =
        when (kind) {
            SpanKind.Stop -> PantopusColors.business
            SpanKind.Busy -> PantopusColors.appTextSecondary
            SpanKind.Free -> PantopusColors.appSurfaceSunken
        }
    val filled = clip(shape).background(fill)
    return if (kind == SpanKind.Free) filled.border(1.dp, PantopusColors.appBorderStrong, shape) else filled
}
