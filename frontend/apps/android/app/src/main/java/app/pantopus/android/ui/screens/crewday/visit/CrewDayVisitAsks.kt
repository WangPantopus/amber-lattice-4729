package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayAskDto
import app.pantopus.android.data.api.models.crewday.CrewDayCanAskDateDto
import app.pantopus.android.data.api.models.crewday.CrewDayNamedDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crew.CrewDayDateField
import app.pantopus.android.ui.screens.crewday.crew.dayWords
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate

/** What somebody asked, in the server's words: what it is about, until when, and what came of it. [said] stands on the page already. */
@Composable
internal fun CrewDayAskWords(
    ask: CrewDayAskDto,
    said: String? = null,
) {
    ask.text?.takeIf { it != said }?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
    if (ask.offer == null) ask.dates.forEach { CrewDayIconLine(PantopusIcon.CalendarDays, "${it.dateText}, ${it.partText}") }
    listOfNotNull(ask.note, ask.crewNote).filter(String::isNotBlank).forEach {
        Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
    }
    ask.endsText?.let { CrewDayIconLine(PantopusIcon.Clock, it, style = smallBold) }
    ask.answerText?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
}

private val ANSWERS = setOf("share", "no", "yes")

/** What the crew asked this home, and this home's own question about another day. A step this build doesn't know is left out. */
@Composable
internal fun Asks(
    visit: CrewDayVisitDto,
    busy: String?,
    viewModel: CrewDayVisitViewModel,
    onPhoto: () -> Unit,
    onCard: () -> Unit,
) {
    val old by viewModel.termsOld.collectAsStateWithLifecycle()
    visit.asks.forEach { ask ->
        CrewDayCard(title = ask.title, modifier = Modifier.testTag("crewDay.ask.${ask.kind}")) {
            CrewDayAskWords(ask, visit.state.body)
            val terms = visit.yes?.date?.takeIf { ask.holdsCard && it.isWhole }
            if (ask.holdsCard) AskYes(visit, ask, terms, busy, viewModel, onCard)
            val shown = ask.actions.filterNot { it.key == "yes" && ask.holdsCard && old }
            shown.filter { it.key in ANSWERS || it.key == "send_photo" || it.key == "end" }.forEach { step ->
                CrewDayButton(
                    step.label,
                    {
                        when (step.key) {
                            "send_photo" -> onPhoto()
                            "end" -> viewModel.endAsk(ask)
                            else -> viewModel.answerAsk(ask, step.key, terms)
                        }
                    },
                    Modifier.testTag("crewDay.ask.${step.key}"),
                    crewDayButtonStyle(step.style),
                    busy = busy == CrewDayVisitViewModel.ASK + step.key,
                    enabled = busy == null || busy == CrewDayVisitViewModel.ASK + step.key,
                )
            }
        }
    }
}

/** What the yes to the crew's day does to the card, beside it. */
@Composable
private fun AskYes(
    visit: CrewDayVisitDto,
    ask: CrewDayAskDto,
    terms: CrewDayYesTermsDto?,
    busy: String?,
    viewModel: CrewDayVisitViewModel,
    onCard: () -> Unit,
) {
    val otherCard by viewModel.askCard.collectAsStateWithLifecycle()
    val old by viewModel.termsOld.collectAsStateWithLifecycle()
    val checking by viewModel.checking.collectAsStateWithLifecycle()
    if (old) return TermsAgain(checking, viewModel::checkAgain)
    (terms?.text ?: ask.card?.text)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
    if (visit.takesCard && (otherCard || ask.needsCard)) {
        CrewDayButton(
            "Use another card",
            onCard,
            Modifier.testTag("crewDay.ask.card"),
            CrewDayButtonStyle.Secondary,
            busy = busy == CrewDayVisitViewModel.CARD,
            enabled = busy == null || busy == CrewDayVisitViewModel.CARD,
        )
    }
}

/** In the place of a yes to terms from before: what stands now has to be read first. */
@Composable
internal fun TermsAgain(
    checking: Boolean,
    onCheck: () -> Unit,
) = CrewDayButton("Check again", onCheck, Modifier.testTag("crewDay.terms.again"), CrewDayButtonStyle.Secondary, busy = checking)

/** The ask a photo can still answer. */
internal fun CrewDayVisitDto.photoAsk(): CrewDayAskDto? = asks.firstOrNull { ask -> ask.actions.any { it.key == "send_photo" } }

/** One more photo for the crew. Three are the most: with three already there, one makes room. */
@Composable
internal fun AskPhotoSheet(
    visit: CrewDayVisitDto,
    ask: CrewDayAskDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val photos by viewModel.askPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.askPhotos.reading.collectAsStateWithLifecycle()
    var out by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val stored = visit.request?.photos.orEmpty()
    val keep = stored.filter { it.path !in out }
    val working = busy == CrewDayVisitViewModel.ASK_PHOTO
    CrewDaySheet(ask.title, onClose, "crewDay.askPhoto") {
        ask.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.body, color = PantopusColors.appTextStrong)
        }
        ask.text?.let { CrewDayQuiet(it) }
        CrewDayPhotos(keep, "Your photo", onRemove = { path -> out = out + path })
        if (keep.size + photos.size >= viewModel.askPhotos.max && photos.isEmpty()) {
            CrewDayQuiet("They have three photos already. Take one out to make room.")
        }
        CrewDayPhotoPicker(photos, viewModel.askPhotos, stored = keep.size, enabled = !working)
        CrewDayProblem(problem)
        CrewDayButton(
            "Send",
            { viewModel.sendAskedPhoto(ask, keep.map { it.path }) },
            Modifier.testTag("crewDay.askPhoto.send"),
            busy = working,
            enabled = photos.isNotEmpty() && reading == 0 && photos.all { it.path != null },
        )
    }
}

private const val MOST_DAYS = 3
private val PARTS = listOf("morning" to "Morning", "afternoon" to "Afternoon", "any" to "Any time")

/**
 * Asks the crew for another day. The home names days: nothing here is called open, since the crew's phone jobs aren't on
 * Pantopus. What happens to its card stands beside the button, and goes with it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AskDateSheet(
    visit: CrewDayVisitDto,
    may: CrewDayCanAskDateDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    // Each as "2027-01-15|morning"; an empty date isn't picked yet.
    var days by rememberSaveable { mutableStateOf(listOf(NO_DAY)) }
    var note by rememberSaveable { mutableStateOf("") }
    val named = days.map { it.substringBefore('|') to it.substringAfter('|') }.filter { it.first.isNotEmpty() }
    val late = named.any { it.first > may.lastDate }
    val old by viewModel.termsOld.collectAsStateWithLifecycle()
    val checking by viewModel.checking.collectAsStateWithLifecycle()
    // While the crew's own day waits for a yes, those terms are for that one.
    val terms = visit.yes?.date?.takeIf { it.isWhole && visit.asks.none { ask -> ask.holdsCard } }

    fun set(
        at: Int,
        date: String,
        part: String,
    ) {
        days = days.mapIndexed { i, old -> if (i == at) "$date|$part" else old }
    }
    CrewDaySheet(
        "Ask for another day",
        onClose,
        "crewDay.askDate",
        subhead = "Your visit stays as it is until ${visit.day.crew?.name ?: "the crew"} agrees. Ask by ${may.untilText}.",
        foot = {
            CrewDayProblem(problem ?: "Pick days until ${dayWords(may.lastDate)}.".takeIf { late })
            if (old) {
                TermsAgain(checking, viewModel::checkAgain)
                return@CrewDaySheet
            }
            val words = terms?.text ?: may.cardText
            if (words.isNotBlank()) Text(words, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
            CrewDayButton(
                "Ask for ${if (named.size > 1) "one of these days" else "this day"}",
                { viewModel.askDate(named.map { (date, part) -> CrewDayNamedDateBody(date, part) }, note, terms) },
                Modifier.testTag("crewDay.askDate.send"),
                busy = busy == CrewDayVisitViewModel.ASK_DATE,
                enabled = named.isNotEmpty() && !late,
            )
        },
    ) {
        may.daysText?.let { CrewDayQuiet("For now, visits are ${listOfNotNull(it, may.hoursText).joinToString(", ")}.") }
        days.forEachIndexed { at, day ->
            val date = day.substringBefore('|')
            val part = day.substringAfter('|')
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayDateField(
                    if (days.size > 1) "Day ${at + 1}" else "Which day?",
                    date,
                    { set(at, it, part) },
                    earliest = runCatching { LocalDate.parse(may.firstDate) }.getOrNull(),
                )
                FlowRow(
                    modifier = Modifier.selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    PARTS.forEach { (key, words) -> CrewDayPill(words, part == key, { set(at, date, key) }) }
                }
                if (days.size > 1) {
                    CrewDayButton(
                        "Take out day ${at + 1}",
                        { days = days.filterIndexed { i, _ -> i != at } },
                        style = CrewDayButtonStyle.Quiet,
                    )
                }
            }
        }
        if (days.size < MOST_DAYS && days.none { it.startsWith("|") }) {
            CrewDayButton("Add another day that works", { days = days + NO_DAY }, style = CrewDayButtonStyle.Secondary)
        }
        CrewDayField(
            "Anything they should know? (optional)",
            note,
            { note = it },
            lines = 2,
            max = NOTE_MAX,
            testTag = "crewDay.askDate.note",
        )
    }
}

private const val NO_DAY = "|any"
private const val NOTE_MAX = 300
