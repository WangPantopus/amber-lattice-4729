package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewScheduleSpanDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import java.time.LocalDate

/** Each team's week, and what takes everybody's time. */
@Composable
fun CrewScheduleScreen(
    onBack: () -> Unit,
    onOpenDay: (dayId: String) -> Unit,
    viewModel: CrewScheduleViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    CrewDayPage("Team schedule", onBack, state, viewModel::load, "crewDay.schedule", toast, crew = true) { now ->
        CrewDayColumn(stands = now.from) {
            if (now.from.isEmpty()) {
                CrewDayCard { CrewDayQuiet("The schedule isn't available here.") }
                return@CrewDayColumn
            }
            val last = runCatching { LocalDate.parse(now.from).plusDays(now.days - 1L).toString() }.getOrDefault(now.from)
            CrewDayHeading("${shortDay(now.from)} to ${shortDay(last)}")
            CrewDayButton(
                "Later",
                { viewModel.week(forward = true) },
                Modifier.testTag("crewDay.schedule.later"),
                CrewDayButtonStyle.Secondary,
                PantopusIcon.ChevronRight,
            )
            CrewDayButton(
                "Earlier",
                { viewModel.week(forward = false) },
                Modifier.testTag("crewDay.schedule.earlier"),
                CrewDayButtonStyle.Quiet,
                PantopusIcon.ChevronLeft,
            )
            now.teams.forEach { Spans(it.name, it.spans, onOpenDay) }
            if (now.business.isNotEmpty()) Spans("Everybody's time", now.business, onOpenDay)
        }
    }
}

@Composable
private fun Spans(
    title: String,
    spans: List<CrewScheduleSpanDto>,
    onOpenDay: (dayId: String) -> Unit,
) {
    CrewDayCard(title = title, modifier = Modifier.testTag("crewDay.schedule.team")) {
        if (spans.isEmpty()) CrewDayQuiet("Nothing planned.")
        spans.forEach { span ->
            val day = span.crewDayId?.takeIf(String::isNotEmpty)
            val head = "${span.dateText}, ${span.timeText}"
            val lines = listOf(what(span)) + span.shares
            if (day != null) {
                CrewOpenRow(head, { onOpenDay(day) }, "crewDay.schedule.day", lines)
            } else {
                Text(head, style = PantopusTextStyle.body, color = PantopusColors.appText)
                lines.forEach { CrewDayQuiet(it) }
            }
        }
    }
}

/** Only a Crew Day has a title; the rest is its kind, never whose it is. A moved visit says so, beside its day's title. */
private fun what(span: CrewScheduleSpanDto): String {
    val title = span.title?.takeIf(String::isNotEmpty)
    if (span.kind == "moved_visit") return listOfNotNull("Moved visit", title).joinToString(": ")
    return title ?: when (span.kind) {
        "crew_day" -> "Crew Day"
        "appointment" -> "Appointment"
        "request" -> "Street request"
        "calendar" -> "Calendar"
        else -> "Busy"
    }
}
