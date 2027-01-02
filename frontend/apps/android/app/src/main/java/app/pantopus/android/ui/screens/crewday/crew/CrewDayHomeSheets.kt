package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** Extra work filled in from a check of the home; sent like any other. */
private const val EXTRA_FOUND = "extra_found"

/** One step about a home, by its key. */
@Composable
internal fun CrewDayHomeSheet(
    step: String,
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
    /** Goes on to another step: another time from "Can't get in", extra work from a check of the home. */
    onStep: (String) -> Unit,
) {
    val working = busy == step
    when (step) {
        "quote" -> {
            val mixed by viewModel.mixed.collectAsStateWithLifecycle()
            LaunchedEffect(home.id) { viewModel.lookForLengths() }
            QuoteSheet(home, mixed, working, problem, onClose, viewModel::quote)
        }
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
                "It's free for them. Any hold still on their card is let go, and the spot opens for the next home. " +
                    "Other prices stay the same.",
                "Release at no charge",
                "",
                working,
                problem,
                onClose,
                viewModel::release,
            )
        "extra" -> ExtraSheet(home, viewModel, working, problem, onClose)
        CrewDayHomeViewModel.SCOPE -> ScopeSheet(home, viewModel, working, problem, onClose) { onStep(EXTRA_FOUND) }
        EXTRA_FOUND -> {
            val found by viewModel.found.collectAsStateWithLifecycle()
            ExtraSheet(home, viewModel, busy == "extra", problem, onClose, found, checked = true)
        }
        "extra_note" -> ExtraNoteSheet(viewModel, working, problem, onClose)
        "on_the_way" -> ArrivingSheet(home, viewModel, working, problem, { onStep("new_time") }, onClose)
        "cant_get_in" ->
            BlockedSheet(
                home.address?.line ?: home.label,
                working,
                problem,
                { onStep("new_time") }.takeIf { home.has("new_time") },
                { viewModel.simple(SKIP) }.takeIf { home.has(SKIP) },
                onClose,
                viewModel::cantGetIn,
            )
        in CASE_SHEETS -> CaseSheet(step, home, viewModel, working, problem, onClose)
        in ASK_SHEETS -> AskSheet(step, home, viewModel, working, problem, onClose)
        in STOP_SHEETS -> StopWorkSheet(step, home, viewModel, working, problem, onClose)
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
    mixed: Boolean,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (Int, String, Int?) -> Unit,
) {
    var typed by rememberSaveable { mutableStateOf(crewDollarsTyped(home.priceCents)) }
    var minutes by rememberSaveable { mutableStateOf("") }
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
        if (mixed) {
            CrewDayField(
                "Minutes it takes, with the way there (optional)",
                minutes,
                { typedNow -> minutes = typedNow.filter(Char::isDigit).take(MINUTE_DIGITS) },
                hint = "Only you see this.",
                testTag = "crewDay.quote.minutes",
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
        CrewDayProblem(problem)
        CrewDayButton(
            cents?.let { "Send quote for ${crewDollars(it)}" } ?: "Send quote",
            { cents?.let { onSend(it, scope, minutes.toIntOrNull()) } },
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

/** 10 to 600 minutes. */
private const val MINUTE_DIGITS = 3

private val ARRIVALS = listOf(10, 20, 30, 45, 60)
internal const val USUAL_ARRIVAL = 20

/** "Arriving in about": 20 minutes unless another is tapped. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ArrivalPicker(
    minutes: Int,
    /** "until 12 PM"; null from an older server. */
    agreed: String?,
    onMinutes: (Int) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("Arriving in about", style = smallBold)
        agreed?.let { CrewDayQuiet("They agreed to a visit $it.") }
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
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onOther: () -> Unit,
    onClose: () -> Unit,
) {
    val late by viewModel.outOfReach.collectAsStateWithLifecycle()
    var minutes by rememberSaveable { mutableIntStateOf(USUAL_ARRIVAL) }
    CrewDaySheet("On our way", onClose, "crewDay.arriving", subhead = home.address?.line ?: home.label) {
        ArrivalPicker(minutes, home.agreedUntilText) { minutes = it }
        CrewDayProblem(problem)
        CrewDayButton("Tell this home", { viewModel.onTheWay(minutes) }, Modifier.testTag("crewDay.arriving.send"), busy = working)
        if (late && problem != null && home.has(NEW_TIME)) {
            CrewDayButton(
                "Offer another day",
                onOther,
                Modifier.testTag("crewDay.arriving.other"),
                CrewDayButtonStyle.Secondary,
                PantopusIcon.CalendarClock,
            )
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun BlockedSheet(
    where: String,
    working: Boolean,
    problem: String?,
    onOther: (() -> Unit)?,
    /** Once the household was asked. */
    onSkip: (() -> Unit)?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("We're outside and can't get in. Can you open the gate or tell us how?") }
    CrewDaySheet("Can't get in", onClose, "crewDay.blocked", subhead = where) {
        CrewDayField(
            "Message",
            note,
            { note = it },
            hint = "Only this household gets it. You don't see their number.",
            lines = 3,
            max = 300,
        )
        CrewDayProblem(problem)
        CrewDayButton("Tell the home we're outside", { onSend(note) }, Modifier.testTag("crewDay.blocked.send"), busy = working)
        onOther?.let {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("No answer?", style = smallBold)
                CrewDayQuiet("Go on to your next stop, and come back if they open. Never report work here that wasn't done.")
                onSkip?.let { skip ->
                    CrewDayButton(
                        "Skip for now",
                        skip,
                        Modifier.testTag("crewDay.blocked.skip"),
                        CrewDayButtonStyle.Secondary,
                        enabled = !working,
                    )
                }
                CrewDayButton(
                    "Offer another time",
                    it,
                    Modifier.testTag("crewDay.blocked.other"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.CalendarClock,
                    enabled = !working,
                )
            }
        }
    }
}

/** A replacement may be required when another file on the report can't be read. */
@Composable
internal fun CrewDayPhotoOutSheet(
    review: CrewDayPhotoReview,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onTake: () -> Unit,
) {
    val photos by review.tray.photos.collectAsStateWithLifecycle()
    CrewDaySheet("Take this photo out?", onClose, "crewDay.photoOut") {
        Text("The home can't see it any more. This can't be undone.", style = PantopusTextStyle.body, color = PantopusColors.appTextStrong)
        if (review.needsPhoto) {
            CrewDayCaution("The report needs a photo. Add one that takes its place.")
            CrewDayPhotoPicker(photos, review.tray, enabled = !working)
        }
        CrewDayProblem(problem)
        CrewDayButton(
            "Take it out",
            onTake,
            Modifier.testTag("crewDay.photoOut.take"),
            CrewDayButtonStyle.Danger,
            busy = working,
            enabled = !review.needsPhoto || review.replacement() != null,
        )
    }
}
