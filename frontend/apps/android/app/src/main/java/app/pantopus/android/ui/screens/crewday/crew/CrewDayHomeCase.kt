package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferToSettleDto
import app.pantopus.android.data.api.models.crewday.CrewDayProblemAnswerBody
import app.pantopus.android.ui.screens.crewday.CrewDayAppealSheet
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaseFile
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayComingBack
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayHistory
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoOut
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySettleOffer
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.LOWER_PRICE
import app.pantopus.android.ui.screens.crewday.LocalCrewDayPhotoOut
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate

private const val FINISH = "problem_finish"
private const val LOWER = "problem_lower"
private const val EXPLAIN = "problem_explain"
private const val DONE = "problem_done"
private const val APPEAL = "problem_appeal"
internal val CASE_SHEETS = setOf(FINISH, LOWER, EXPLAIN, DONE, APPEAL)

/** Coming back puts reported work right; before a report it is another time for the visit. */
private fun CrewDayHomeDto.mayComeBack(): Boolean = problem?.can?.finish ?: (state.group == "reported")

private fun CrewDayHomeDto.lowerLabel(): String = if (stop != null) "Offer a price for what was done" else "Offer a lower price"

/** Pantopus opens a case over a late report too: then nobody said anything. */
private fun CrewDayHomeDto.caseTitle(): String =
    if (problem?.note.isNullOrBlank() && problemPhotos.isEmpty()) "Under review" else "What they reported"

/** What the household reported, what this crew can still offer, and what came of it. */
@Composable
internal fun HomeCase(
    home: CrewDayHomeDto,
    returning: CrewDayPhotoOut?,
    onStep: (String) -> Unit,
) {
    val report = home.problem ?: return
    val can = report.can
    CrewDayCard(title = home.caseTitle()) {
        report.kindLabel?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        report.note?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        CrewDayPhotos(home.problemPhotos, "Photo from the report")
        report.moneyText?.let { CrewDayQuiet(it) }
        CrewDayCaseFile(report.caseNo, report.next, report.ownerText)
        if (report.status == "open" && report.withSupport && !can.propose) {
            CrewDayQuiet("Pantopus support has this. Message the household if you can put it right.")
        }
    }
    report.offer?.let { LastOffer(it, report.originalTotalCents) }
    report.comingBack?.let { visit ->
        CompositionLocalProvider(LocalCrewDayPhotoOut provides returning) { CrewDayComingBack(visit) }
    }
    if (can.finishDone) CrewDayButton("Report the return visit done", { onStep(DONE) }, Modifier.testTag("crewDay.case.done"))
    if (can.propose) {
        CrewDayCard(
            title = if (report.offer?.waits == true) "Offer something else" else "Your answer",
            modifier = Modifier.testTag("crewDay.case.answer"),
        ) {
            if (home.mayComeBack()) {
                CrewDayButton(
                    "Offer to come back",
                    { onStep(FINISH) },
                    Modifier.testTag("crewDay.case.finish"),
                    icon = PantopusIcon.CalendarClock,
                )
            }
            if (can.lowerPrice) {
                CrewDayButton(
                    home.lowerLabel(),
                    { onStep(LOWER) },
                    Modifier.testTag("crewDay.case.lower"),
                    CrewDayButtonStyle.Secondary,
                )
            }
            CrewDayButton(
                "Explain with photos",
                { onStep(EXPLAIN) },
                Modifier.testTag("crewDay.case.explain"),
                CrewDayButtonStyle.Secondary,
            )
        }
    }
    if (can.appeal) {
        CrewDayButton("I don't agree with this", {
            onStep(APPEAL)
        }, Modifier.testTag("crewDay.case.appeal"), CrewDayButtonStyle.Quiet)
    }
    CrewDayHistory(report.history)
}

/** What this crew offered last, and whose turn that makes it. */
@Composable
private fun LastOffer(
    offer: CrewDayOfferToSettleDto,
    original: Int?,
) {
    CrewDayCard(
        title =
            when {
                offer.isOpen -> "Your offer, waiting for an answer"
                offer.isChecking -> "Your offer, waiting for Pantopus"
                else -> "Your last offer"
            },
        modifier = Modifier.testTag("crewDay.case.offer"),
    ) {
        CrewDaySettleOffer(offer, original)
        when (offer.status) {
            "checking" -> CrewDayQuiet("The household sees it once Pantopus has somebody on duty then.")
            "no_cover" -> CrewDayCaution("Nobody at Pantopus is on duty then. Offer another day, and the household is asked.")
        }
    }
}

@Composable
@Suppress("LongParameterList")
internal fun CaseSheet(
    step: String,
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    when (step) {
        FINISH -> ComeBackSheet(home, viewModel, working, problem, onClose)
        LOWER -> LowerSheet(home, viewModel, working, problem, onClose)
        EXPLAIN ->
            NoteAndPhotos(
                "Explain what happened",
                "The household and Pantopus support read this.",
                "Send my answer",
                0,
                viewModel,
                working,
                problem,
                onClose,
            ) {
                viewModel.answerProblem(EXPLAIN, CrewDayProblemAnswerBody("explain", it))
            }
        DONE ->
            NoteAndPhotos(
                "Report the return visit",
                "Show what was put right.",
                "Report it done",
                1,
                viewModel,
                working,
                problem,
                onClose,
            ) {
                viewModel.finishProblem(it)
            }
        APPEAL -> CrewDayAppealSheet(working, problem, onClose, viewModel::appeal)
    }
}

@Composable
private fun ComeBackSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val days = home.problem?.returnDays
    val last = runCatching { LocalDate.parse(days?.until.orEmpty()) }.getOrNull()
    var date by rememberSaveable { mutableStateOf("") }
    var start by rememberSaveable { mutableStateOf(days?.windowStart ?: home.day?.windowStart ?: "09:00") }
    var end by rememberSaveable { mutableStateOf(days?.windowEnd ?: home.day?.windowEnd ?: "11:00") }
    var note by rememberSaveable { mutableStateOf("") }
    val first = days?.windowStart?.let { from -> days.windowEnd?.let { from to it } }
    val day = days?.dates?.firstOrNull { it.date == date }
    CrewDaySheet(
        "Offer to come back",
        onClose,
        "crewDay.case.finishSheet",
        subhead = "You put it right at no extra cost. Their payment waits until it's settled.",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                "Send this offer",
                { viewModel.answerProblem(FINISH, CrewDayProblemAnswerBody("finish", note.trim(), date, start, end)) },
                Modifier.testTag("crewDay.case.send"),
                busy = working,
                enabled = date.isNotEmpty() && note.isNotBlank(),
            )
        },
    ) {
        CrewDayDateField(
            "When",
            date,
            { next ->
                // Hours that nobody changed become those of the day that is picked.
                val untouched = start to end in listOfNotNull(first, day?.let { it.windowStart to it.windowEnd })
                val hours = days?.dates?.firstOrNull { it.date == next }?.takeIf { untouched }
                date = next
                start = hours?.windowStart ?: start
                end = hours?.windowEnd ?: end
            },
            earliest = runCatching { LocalDate.parse(days?.first.orEmpty()) }.getOrNull() ?: LocalDate.now(),
            latest = last,
            hint = last?.let { "By ${dayWords(it.toString())}." } ?: "Within the next three weeks.",
        )
        days?.text?.let { CrewDayQuiet(it) }
        CrewDayHours(start, end) { from, until ->
            start = from
            end = until
        }
        day?.hoursText?.let { CrewDayQuiet("Hours on that date: $it.") }
        if (day?.atOnce == false) CrewDayQuiet("Pantopus first makes sure somebody is on duty that day. Then the household is asked.")
        CrewDayField("What you'll do", note, { note = it }, lines = 3, max = 500, testTag = "crewDay.case.note")
    }
}

@Composable
private fun LowerSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    var typed by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    val now = home.paysNowCents ?: home.priceCents ?: 0
    // Nothing at all is a real offer here.
    val total = if (typed.trim().removePrefix("$") in ZERO) 0 else crewCents(typed)
    // Stopped work is never charged in full.
    val part = home.stop != null
    val fits = total != null && if (part) total < now else total <= now
    val most = if (part) "It has to be less than ${crewDollars(now)}." else "It can't be more than ${crewDollars(now)}."
    CrewDaySheet(
        home.lowerLabel(),
        onClose,
        "crewDay.case.lowerSheet",
        subhead = "They pay this instead, tax included, once they say yes. It can be anything down to $0.",
        foot = {
            CrewDayProblem(problem ?: most.takeIf { total != null && !fits })
            CrewDayButton(
                if (total != null && fits) "Offer ${crewDollars(total)}" else "Send this offer",
                { viewModel.answerProblem(LOWER, CrewDayProblemAnswerBody(LOWER_PRICE, note.trim(), totalCents = total)) },
                Modifier.testTag("crewDay.case.send"),
                busy = working,
                enabled = fits && note.isNotBlank(),
            )
        },
    ) {
        CrewDayMoneyField("New total, tax included", typed, { typed = it }, placeholder = crewDollars(now), testTag = "crewDay.case.total")
        CrewDayRows(
            listOfNotNull(
                home.refundedCents?.takeIf { it > 0 }?.let { CrewDayRowText("Given back so far", crewDollars(-it)) },
                CrewDayRowText("They'd pay now", crewDollars(now)),
                total?.takeIf { fits }?.let { CrewDayRowText("Taken off", crewDollars(it - now), strong = true) },
            ),
            lined = true,
        )
        CrewDayField("Why", note, { note = it }, lines = 3, max = 500, testTag = "crewDay.case.note")
    }
}

private val ZERO = setOf("0", "0.0", "0.00")

@Composable
@Suppress("LongParameterList")
private fun NoteAndPhotos(
    title: String,
    subhead: String,
    submit: String,
    least: Int,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    val photos by viewModel.answerPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.answerPhotos.reading.collectAsStateWithLifecycle()
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet(
        title,
        onClose,
        "crewDay.case.noteSheet",
        subhead = subhead,
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                submit,
                { onSend(note.trim()) },
                Modifier.testTag("crewDay.case.send"),
                busy = working,
                enabled = note.isNotBlank() && photos.size >= least && reading == 0 && photos.none { it.sending },
            )
        },
    ) {
        CrewDayField("What happened", note, { note = it }, lines = 4, max = 1000, testTag = "crewDay.case.note")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading(if (least > 0) "Photos" else "Photos (optional)", style = smallBold)
            CrewDayPhotoPicker(photos, viewModel.answerPhotos, enabled = !working)
        }
    }
}
