package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** One step about a home, by its key. */
@Composable
internal fun CrewDayHomeSheet(
    step: String,
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val working = busy == step
    when (step) {
        "quote" -> QuoteSheet(home, working, problem, onClose, viewModel::quote)
        "decline" ->
            NoteSheet(
                "Can't take ${home.label}?",
                null,
                "Tell them",
                "We don't do three-story homes.",
                working,
                problem,
                onClose,
                viewModel::decline,
            )
        "release" ->
            NoteSheet(
                "Release ${home.label}?",
                "They pay nothing, their card hold is let go, and the spot opens for the next home. Other prices stay the same.",
                "Release at no charge",
                "",
                working,
                problem,
                onClose,
                viewModel::release,
            )
        "extra" -> ExtraSheet(home, working, problem, onClose, viewModel::proposeExtra)
        "on_the_way" -> ArrivingSheet(home.address?.line ?: home.label, working, problem, onClose, viewModel::onTheWay)
        "cant_get_in" -> BlockedSheet(working, problem, onClose, viewModel::cantGetIn)
        "done" -> DoneSheet(viewModel, working, problem, onClose)
        "new_time" ->
            CrewDaySheet("Offer another time", onClose, "crewDay.newTime") {
                CrewDayDatesForm(
                    min = 1,
                    windowStart = home.day?.windowStart ?: "08:00",
                    windowEnd = home.day?.windowEnd ?: "14:00",
                    words = "",
                    submitLabel = "Send these times",
                    busy = working,
                    problem = problem,
                    onSubmit = viewModel::offerTime,
                )
            }
    }
}

@Composable
private fun QuoteSheet(
    home: CrewDayHomeDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (Int, String) -> Unit,
) {
    var typed by rememberSaveable { mutableStateOf(crewDollarsTyped(home.priceCents)) }
    var scope by rememberSaveable { mutableStateOf(home.scope?.takeIf(String::isNotBlank) ?: home.included.sentences()) }
    val cents = crewCents(typed)
    CrewDaySheet("Quote ${home.label}", onClose, "crewDay.quote") {
        CrewDayMoneyField("Total, tax included", typed, { typed = it }, testTag = "crewDay.quote.total")
        CrewDayField(
            "What it includes",
            scope,
            { scope = it },
            hint = "They approve exactly this price and scope. It stands even if you change it later in a message.",
            lines = 3,
        )
        CrewDayProblem(problem)
        CrewDayButton(
            cents?.let { "Send quote for ${crewDollars(it)}" } ?: "Send quote",
            { cents?.let { onSend(it, scope) } },
            Modifier.testTag("crewDay.quote.send"),
            busy = working,
            enabled = cents != null && scope.isNotBlank(),
        )
    }
}

@Composable
@Suppress("LongParameterList")
private fun NoteSheet(
    title: String,
    body: String?,
    submit: String,
    placeholder: String,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet(title, onClose, "crewDay.note") {
        body?.let { Text(it, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong) }
        CrewDayField("A short note (optional)", note, { note = it }, placeholder = placeholder, lines = 2)
        CrewDayProblem(problem)
        CrewDayButton(submit, { onSend(note) }, busy = working)
    }
}

@Composable
private fun ExtraSheet(
    home: CrewDayHomeDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String, Int) -> Unit,
) {
    var what by rememberSaveable { mutableStateOf("") }
    var typed by rememberSaveable { mutableStateOf("") }
    val cents = crewCents(typed)
    val wait = "Wait for their approval before you start it."
    CrewDaySheet("Propose extra work", onClose, "crewDay.extra") {
        CrewDayField("What is it?", what, {
            what = it
        }, placeholder = "Flush the detached garage downspout", lines = 2, testTag = "crewDay.extra.what")
        CrewDayMoneyField(
            "Added price, tax included",
            typed,
            { typed = it },
            hint = cents?.let { "New total ${crewDollars((home.priceCents ?: 0) + it)}. $wait" } ?: wait,
            placeholder = "$30",
            testTag = "crewDay.extra.amount",
        )
        CrewDayProblem(problem)
        CrewDayButton(
            "Send for approval",
            { cents?.let { onSend(what, it) } },
            busy = working,
            enabled = cents != null && what.isNotBlank(),
        )
    }
}

private val ARRIVALS = listOf(10, 20, 30, 45, 60)
internal const val USUAL_ARRIVAL = 20

/** "Arriving in about": 20 minutes unless another is tapped. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ArrivalPicker(
    minutes: Int,
    onMinutes: (Int) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("Arriving in about", style = smallBold)
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            ARRIVALS.forEach { CrewDayPill("$it min", minutes == it, { onMinutes(it) }) }
        }
    }
}

/** "On our way", or another time once a home was told. */
@Composable
private fun ArrivingSheet(
    where: String,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (Int) -> Unit,
) {
    var minutes by rememberSaveable { mutableIntStateOf(USUAL_ARRIVAL) }
    CrewDaySheet("On our way", onClose, "crewDay.arriving", subhead = where) {
        ArrivalPicker(minutes) { minutes = it }
        CrewDayProblem(problem)
        CrewDayButton("Tell this home", { onSend(minutes) }, Modifier.testTag("crewDay.arriving.send"), busy = working)
    }
}

@Composable
private fun BlockedSheet(
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("We're outside and can't get in. Can you open the gate or tell us how?") }
    CrewDaySheet("Can't get in", onClose, "crewDay.blocked") {
        CrewDayField(
            "Message",
            note,
            { note = it },
            hint = "Only this household gets it. If it stays blocked, offer another time. Never report unfinished work as done.",
            lines = 3,
            max = 300,
        )
        CrewDayProblem(problem)
        CrewDayButton("Ask the household", { onSend(note) }, busy = working)
    }
}

/** Photos and a summary of the finished work. The summary starts empty: the household reads what was done at its home. */
@Composable
private fun DoneSheet(
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val photos by viewModel.photos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.photos.reading.collectAsStateWithLifecycle()
    val summary by viewModel.summary.collectAsStateWithLifecycle()
    var pressed by rememberSaveable { mutableStateOf(false) }
    val missing =
        when {
            reading > 0 || photos.any { it.sending } -> "Your photos are still being added."
            photos.none { it.path != null } -> "Add one to eight photos of the finished work."
            summary.isBlank() -> "Write a short summary of the work."
            else -> null
        }
    CrewDaySheet("Report the work done", onClose, "crewDay.done", subhead = "They see the first photo large, then the rest.") {
        CrewDayPhotoPicker(photos, viewModel.photos, enabled = !working)
        CrewDayField(
            label = "What you did here",
            value = summary,
            onValue = viewModel::writeSummary,
            placeholder = "Gutters cleared, downspouts flushed, debris hauled away. Back left downspout was packed.",
            hint = "They see this and the photos, and have 24 hours to look before the charge.",
            lines = 3,
            enabled = !working,
            testTag = "crewDay.done.summary",
        )
        CrewDayProblem(problem ?: missing.takeIf { pressed })
        CrewDayButton(
            "Report done",
            {
                pressed = true
                if (missing == null) viewModel.reportDone()
            },
            Modifier.testTag("crewDay.done.send"),
            busy = working,
        )
    }
}
