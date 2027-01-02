package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayResultDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayWhenClosed
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale
import kotlin.math.abs

private const val CENTS = 100

/** Always with its cents: these amounts are compared with a bank's. */
internal fun exactDollars(cents: Int): String =
    (if (cents < 0) "−$" else "$") + String.format(Locale.US, "%,d.%02d", abs(cents) / CENTS, abs(cents) % CENTS)

/** How a crew's finished days went, the newest first; opened for one day, that one. */
@Composable
fun CrewDayResultsScreen(
    onBack: () -> Unit,
    onStatement: (dayId: String) -> Unit,
    viewModel: CrewDayResultsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var picked by rememberSaveable { mutableStateOf(viewModel.wanted) }
    var costs by rememberSaveable { mutableStateOf(false) }
    // As typed, for the day it was typed for: a sheet pushed down by accident loses nothing.
    var draft by rememberSaveable(stateSaver = CrewDayCostsDraft.Saver) { mutableStateOf<CrewDayCostsDraft?>(null) }
    val ui = state.loaded
    val day = ui?.days?.let { days -> days.firstOrNull { it.id == picked } ?: days.firstOrNull() }
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(costs) { viewModel.typing = costs }
    CrewDayWhenClosed(state) {
        costs = false
        draft = null
    }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            if (done.key == CrewDayResultsViewModel.OPEN) costs = true
            if (done.key == CrewDayResultsViewModel.SAVE) {
                costs = false
                draft = null
            }
            done.notice?.let(toast::success)
        }
    }
    CrewDayPage("Results", onBack, state, viewModel::load, "crewDay.results", toast, crew = true) { page ->
        CrewDayColumn(stands = day?.id) {
            CrewDayQuiet("How your Crew Days went. ${page.text}")
            if (page.missing) CrewDayQuiet("We couldn't find that day. These are your finished ones.")
            if (day == null) {
                val more = page.next != null
                CrewDayStateCard(
                    "neutral",
                    if (more) "No finished days among the newest" else "Nothing here yet",
                    if (more) "Look at earlier days." else "Your finished Crew Days show up here.",
                )
            } else {
                Sum(day)
                MadeOf(day)
                if (!costs) CrewDayProblem(problem)
                Next(day, busy, { viewModel.openCosts(day.id) }) { onStatement(day.id) }
                if (day.unknown == null) Compared(day)
                Beyond(day)
            }
            if (page.days.size > 1) YourDays(page.days, day?.id) { picked = it }
            if (page.next != null) {
                CrewDayButton(
                    "Earlier days",
                    viewModel::earlier,
                    Modifier.testTag("crewDay.results.earlier"),
                    CrewDayButtonStyle.Quiet,
                    busy = busy == CrewDayResultsViewModel.EARLIER,
                )
            }
            page.guests?.let { CrewDayGuestRatings(it) }
            Seasons(page.seasons)
        }
    }
    if (costs && day != null) {
        CrewPane {
            CrewDayCostsSheet(
                day = day,
                typed = draft?.takeIf { it.isFor(day) } ?: CrewDayCostsDraft.of(day),
                onTyped = { draft = it },
                saving = busy == CrewDayResultsViewModel.SAVE,
                problem = problem,
                onSave = { viewModel.saveCosts(day.id, it) },
                onClose = {
                    viewModel.clearProblem()
                    costs = false
                },
            )
        }
    }
}

/** What the crew can do about the number: say what the day cost it, or look at every part of it. */
@Composable
private fun Next(
    day: CrewDayResultDto,
    busy: String?,
    onCosts: () -> Unit,
    onStatement: () -> Unit,
) {
    CrewDayButton(
        if (day.ownCosts.isEmpty) "Add what it cost you" else "Change your costs",
        onCosts,
        Modifier.testTag("crewDay.results.costs"),
        if (day.ownCosts.isEmpty) CrewDayButtonStyle.Primary else CrewDayButtonStyle.Secondary,
        busy = busy == CrewDayResultsViewModel.OPEN,
    )
    CrewDayButton("See every dollar", onStatement, Modifier.testTag("crewDay.results.statement"), CrewDayButtonStyle.Secondary)
}

/** The big number, and what it is. */
@Composable
private fun Sum(day: CrewDayResultDto) {
    val ink = PantopusColors.appTextInverse
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.businessDark)
                .padding(Spacing.s4)
                .semantics(mergeDescendants = true) {}
                .testTag("crewDay.results.sum"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text("${day.streetText}, ${day.dateText}, ${day.homesText}", style = smallBold, color = ink)
        day.mark()?.let { Text(it, style = PantopusTextStyle.small, color = ink) }
        day.unknown?.let {
            Text(it, style = PantopusTextStyle.small, color = ink, modifier = Modifier.testTag("crewDay.results.working"))
            return@Column
        }
        Text(day.resultText.replaceFirst("-", "−"), style = PantopusTextStyle.h1, color = ink)
        Text(day.resultLine, style = PantopusTextStyle.small, color = ink)
    }
}

/** Why the day has no number: nobody can say yet what the crew gets of any home. Its costs alone would read as a loss. */
private val CrewDayResultDto.unknown: String? get() = working?.takeIf { it.all }?.text

/** A day without a number: what the crew itself said about it, and the notes that don't repeat the line above. */
@Composable
private fun Said(day: CrewDayResultDto) {
    val costs = day.ownCosts
    val rows =
        listOfNotNull(
            costs.workCents?.let { CrewDayRowText("Your work", exactDollars(-it)) },
            costs.tripCents?.let { CrewDayRowText("Your trip", exactDollars(-it)) },
        )
    val notes = listOfNotNull(costs.note?.takeIf(String::isNotBlank)?.let { "“$it”" }) + day.notes.filter { it != day.unknown }
    if (rows.isEmpty() && notes.isEmpty()) return
    CrewDayCard(title = "What it is made of", modifier = Modifier.testTag("crewDay.results.parts")) {
        if (rows.isNotEmpty()) CrewDayRows(rows)
        notes.forEach { CrewDayQuiet(it) }
    }
}

private fun CrewDayResultDto.mark(): String? =
    when {
        estimate -> "Estimate"
        !settled -> "Not final yet"
        else -> null
    }

/** The tax, only where the server's own result has it taken off: one that was never in what the crew gets isn't taken off a second time. */
private val CrewDayResultDto.taxTaken: Int?
    get() {
        val costs = (ownCosts.workCents ?: 0) + (ownCosts.tripCents ?: 0)
        return taxCents.takeIf { it != 0 && netCents - it - costs == resultCents }
    }

/** What the number is made of, each part as the server has it. */
@Composable
private fun MadeOf(day: CrewDayResultDto) {
    if (day.unknown != null) return Said(day)
    val costs = day.ownCosts
    val left =
        when {
            day.leftCents == null -> "Before your own costs"
            day.leftCents!! < 0 -> "Less than it cost you"
            day.estimate -> "You'd keep"
            else -> "Left for you"
        }
    CrewDayCard(title = "What it is made of", modifier = Modifier.testTag("crewDay.results.parts")) {
        CrewDayRows(
            listOfNotNull(
                CrewDayRowText(if (day.estimate) "You'd get" else "You get", exactDollars(day.netCents)),
                day.taxTaken?.let { CrewDayRowText("Sales tax", exactDollars(-it)) },
                costs.workCents?.let { CrewDayRowText("Your work", exactDollars(-it)) },
                costs.tripCents?.let { CrewDayRowText("Your trip", exactDollars(-it)) },
                CrewDayRowText(left, exactDollars(day.resultCents), strong = true),
                day.minutesText?.let { words -> day.crewMinutes?.takeIf { it > 0 }?.let { CrewDayRowText(words, hoursWords(it)) } },
                day.perHourCents?.let { CrewDayRowText("For each hour", exactDollars(it)) },
            ),
        )
        day.taxNote?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it, Modifier.testTag("crewDay.results.tax")) }
        costs.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        day.notes.forEach { CrewDayQuiet(it) }
    }
}

private const val HOUR = 60

/** 330 as "5 hours 30 minutes". */
private fun hoursWords(minutes: Int): String {
    fun count(
        n: Int,
        one: String,
    ) = if (n == 0) null else "$n $one${if (n == 1) "" else "s"}"
    return listOfNotNull(count(minutes / HOUR, "hour"), count(minutes % HOUR, "minute")).joinToString(" ")
}

@Composable
private fun YourDays(
    days: List<CrewDayResultDto>,
    shown: String?,
    onPick: (String) -> Unit,
) = CrewDayCard(title = "Your days") {
    days.forEach { day ->
        val on = day.id == shown
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(if (on) PantopusColors.businessBg else PantopusColors.appSurface)
                    .clickable(role = Role.Button) { onPick(day.id) }
                    .semantics { selected = on }
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s2)
                    .testTag("crewDay.results.day.${day.id}"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(day.streetText, style = semibold, color = PantopusColors.appText)
                CrewDayQuiet("${day.dateText}, ${day.homesText}")
            }
            Column(horizontalAlignment = Alignment.End) {
                if (day.unknown == null) Text(day.resultText.replaceFirst("-", "−"), style = semibold, color = PantopusColors.appText)
                (day.mark() ?: "Before costs".takeIf { day.leftCents == null })?.let { CrewDayQuiet(it) }
            }
        }
    }
}
