package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import app.pantopus.android.data.api.models.crewday.CrewDayScopeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import app.pantopus.android.ui.screens.crewday.rememberCrewDayLeft
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private val MINUTES = listOf(10, 15, 30, 45, 60)
private const val USUAL_MINUTES = 15

/** Extra work with a price: the household sees exactly this, and has minutes to answer. */
@Composable
internal fun ExtraSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    /** A check of the home's answers that costs more: the price and time it gave, still to be read and sent. */
    found: CrewDayScopeDto? = null,
    /** Opened from such a check, also once its answer is gone: a colleague's note is about something else and stays out. */
    checked: Boolean = false,
) {
    val note = home.extraNote.takeUnless { checked }
    var what by rememberSaveable { mutableStateOf(note?.description ?: found?.label.orEmpty()) }
    var typed by rememberSaveable { mutableStateOf(crewDollarsTyped(found?.moreCents)) }
    var minutes by rememberSaveable { mutableIntStateOf(note?.minutes ?: found?.moreMinutes?.takeIf { it > 0 } ?: USUAL_MINUTES) }
    val cents = crewCents(typed)
    val adding = stillAdding(viewModel)
    val photos by viewModel.extraPhotos.photos.collectAsStateWithLifecycle()
    // None can be proposed now: what was typed or photographed stays, and only the button goes.
    val notNow = home.extraNotNowText?.takeIf(String::isNotBlank)
    val begun = photos.isNotEmpty() || what != (note?.description ?: found?.label.orEmpty()) || typed != crewDollarsTyped(found?.moreCents)
    val send: @Composable ColumnScope.() -> Unit = {
        CrewDayProblem(problem)
        CrewDayButton(
            "Send for approval",
            { cents?.let { viewModel.proposeExtra(what, it, minutes, withNote = !checked) } },
            Modifier.testTag("crewDay.extra.send"),
            busy = working,
            enabled = cents != null && what.isNotBlank() && !adding,
        )
    }
    CrewDaySheet(
        "Propose extra work",
        onClose,
        "crewDay.extra",
        subhead = "Go on with the agreed work. Don't start this until they say yes.",
        foot = send.takeIf { notNow == null },
    ) {
        if (notNow != null) {
            CrewDayStateCard("neutral", notNow, null, Modifier.testTag("crewDay.extra.notNow"))
            if (!begun) return@CrewDaySheet
        }
        if (note != null && note.photos.isNotEmpty()) CrewDayPhotos(note.photos, "Photo from ${note.byName ?: "the route"}")
        What(what, { what = it }, !working)
        Evidence(viewModel, !working)
        Longer(minutes) { minutes = it }
        CrewDayMoneyField("Added price, tax included", typed, { typed = it }, placeholder = "$30", testTag = "crewDay.extra.amount")
        val agreed = home.priceCents
        if (cents != null && agreed != null) {
            CrewDayRows(
                listOf(
                    CrewDayRowText("Agreed total", crewDollars(agreed)),
                    CrewDayRowText("Extra", crewDollars(cents)),
                    CrewDayRowText("New total", crewDollars(agreed + cents), strong = true),
                ),
                lined = true,
            )
        }
        CrewDayQuiet("Their first card hold stays. Only the extra is held on top. No answer means no.")
    }
}

/** The same find from someone who can't set a price: it goes to the business, never to the household. */
@Composable
internal fun ExtraNoteSheet(
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    var what by rememberSaveable { mutableStateOf("") }
    var minutes by rememberSaveable { mutableIntStateOf(USUAL_MINUTES) }
    val adding = stillAdding(viewModel)
    CrewDaySheet(
        "Something extra?",
        onClose,
        "crewDay.extraNote",
        subhead = "Your manager checks the time and sends a price. Don't start it until the household says yes.",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                "Send to my manager",
                { viewModel.noteExtra(what, minutes) },
                Modifier.testTag("crewDay.extraNote.send"),
                busy = working,
                enabled = what.isNotBlank() && !adding,
            )
        },
    ) {
        Evidence(viewModel, !working)
        What(what, { what = it }, !working)
        Longer(minutes) { minutes = it }
    }
}

@Composable
private fun stillAdding(viewModel: CrewDayHomeViewModel): Boolean {
    val photos by viewModel.extraPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.extraPhotos.reading.collectAsStateWithLifecycle()
    return reading > 0 || photos.any { it.sending }
}

@Composable
private fun What(
    what: String,
    onWhat: (String) -> Unit,
    enabled: Boolean,
) = CrewDayField(
    "What is it?",
    what,
    onWhat,
    placeholder = "The shed gutter is packed too",
    lines = 2,
    max = 200,
    enabled = enabled,
    testTag = "crewDay.extra.what",
)

@Composable
private fun Evidence(
    viewModel: CrewDayHomeViewModel,
    enabled: Boolean,
) {
    val photos by viewModel.extraPhotos.photos.collectAsStateWithLifecycle()
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("What you found", style = smallBold)
        CrewDayPhotoPicker(photos, viewModel.extraPhotos, enabled = enabled)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Longer(
    minutes: Int,
    onMinutes: (Int) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("How much longer?", style = smallBold)
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            (MINUTES + minutes).distinct().sorted().forEach { CrewDayPill("$it min", minutes == it, { onMinutes(it) }) }
        }
    }
}

/** On a home's page: what a colleague found, the answer still to come, or how the last one ended. */
@Composable
internal fun ExtraNow(
    home: CrewDayHomeDto,
    onPrice: () -> Unit,
) {
    val extra = home.extra ?: home.extraWaiting
    val note = home.extraNote
    val last = home.extraLast?.text?.takeIf(String::isNotBlank)
    when {
        extra?.expiresAt != null -> {
            val left = rememberCrewDayLeft(extra)
            CrewDayStateCard(
                "info",
                "Waiting for the household",
                "${extra.description.orEmpty()}. Go on with the agreed work, and don't start this yet.",
                deadline = listOfNotNull(extra.expiresText, left?.said).joinToString(". ").ifEmpty { null },
            )
        }
        note != null ->
            CrewDayCard(title = "What ${note.byName ?: "the crew"} found", modifier = Modifier.testTag("crewDay.extraNote.card")) {
                CrewDayPhotos(note.photos, "Photo of what was found", lead = true)
                Text(note.description, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong)
                note.minutes?.let { CrewDayQuiet("$it minutes more.") }
                // Where a price can be proposed, it is proposed from here, beside what was found.
                home.actions.firstOrNull { it.key == "extra" }?.let {
                    CrewDayButton(it.label, onPrice, Modifier.testTag("crewDay.extraNote.price"))
                }
            }
        last != null -> CrewDayStateCard(if (home.extraLast?.status == "approved") "good" else "neutral", last, null)
    }
    val approved = home.extras.orEmpty()
    if (approved.isEmpty()) return
    CrewDayCard(title = "Extra work they approved", modifier = Modifier.testTag("crewDay.extras")) {
        CrewDayRows(
            approved.map { CrewDayRowText(it.label, listOfNotNull(it.amountCents?.let(::crewDollars), it.stateText).joinToString(". ")) },
            lined = true,
        )
    }
}
