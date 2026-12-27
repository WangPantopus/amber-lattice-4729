@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.autopilot.week

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.week.WeekActionDto
import app.pantopus.android.data.api.models.week.WeekDayDto
import app.pantopus.android.data.api.models.week.WeekPersonDto
import app.pantopus.android.data.api.models.week.WeekQuestionDto
import app.pantopus.android.data.api.models.week.WeekRowDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.PersonDot
import app.pantopus.android.ui.screens.autopilot.WeekAsk
import app.pantopus.android.ui.screens.autopilot.WeekDoneCard
import app.pantopus.android.ui.screens.autopilot.WeekHouse
import app.pantopus.android.ui.screens.autopilot.WeekJob
import app.pantopus.android.ui.screens.autopilot.WeekProblemLine
import app.pantopus.android.ui.screens.autopilot.WeekQuestion
import app.pantopus.android.ui.screens.autopilot.WeekThen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** What was just done, over what is left: "3 added for the house", "Sam has been asked", or why an answer didn't go. */
@Composable
internal fun WeekSaid(
    state: YourWeekState,
    online: Boolean,
    viewModel: YourWeekViewModel,
    routes: YourWeekRoutes,
) {
    state.unsure?.let { WeekUnsure(state.busy == YourWeekViewModel.CHECK, online, viewModel::checkAgain) }
    if (state.others) {
        Text(
            "Already on the list. Someone at home added them.",
            fontSize = 15.sp,
            lineHeight = 21.sp,
            color = PantopusColors.appText,
            modifier = Modifier.padding(horizontal = 2.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("week.others"),
        )
    }
    val added = state.week?.house?.added
    added?.line?.let { line ->
        WeekDoneCard(
            line,
            added.seenLine,
            "week.added",
            action = (if (state.busy == "undo") "Undoing…" else "Undo").takeIf { added.canUndo },
            onAction = viewModel::undo,
            problem = state.partly ?: state.problem?.takeIf { it.at == WeekPlace.Added }?.words,
            enabled = online && !state.holds,
        )
    }
    // The server's own words for everyone who was asked, also when the page is opened again.
    val waiting = state.week?.asked.orEmpty()
    waiting.forEach { asked ->
        WeekDoneCard(
            asked.title,
            asked.line,
            "week.asked",
            action = "See it",
            onAction = { asked.link?.takeIf(DeepLinkRouter::canRoute)?.let(routes.onOpenLink) ?: routes.onTakenCare() },
        )
    }
    state.asked?.takeIf { waiting.isEmpty() }?.let { name ->
        WeekDoneCard(
            "$name has been asked",
            "Still yours unless $name says yes.",
            "week.asked",
            action = "See it",
            onAction = routes.onTakenCare,
        )
    }
    // Said to a question that is gone: above what is there now, with what it was about.
    val gone = state.problem?.takeIf { it.about != null && it.about.id != state.question?.id } ?: return
    Column(
        modifier = Modifier.padding(horizontal = 2.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(gone.about?.title.orEmpty(), fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        WeekProblemLine(gone.words)
    }
}

/** No answer came to the last tap. Asked again, it is only looked up: nothing is sent twice. */
@Composable
private fun WeekUnsure(
    checking: Boolean,
    online: Boolean,
    onCheck: () -> Unit,
) = CareCard(Modifier.testTag("week.unsure")) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        WeekProblemLine("We couldn't tell if that went through.")
        CareButton(
            if (checking) "Checking…" else "Check again",
            onCheck,
            Modifier.fillMaxWidth().testTag("week.checkAgain"),
            kind = CareButtonKind.Filled,
            enabled = online,
            busy = checking,
        )
    }
}

/** The house's jobs. Once some are added, only what can still be: the rest is said above. */
@Composable
internal fun WeekJobs(
    state: YourWeekState,
    online: Boolean,
    viewModel: YourWeekViewModel,
) {
    val house = state.week?.house ?: return
    val listed = if (house.added?.line != null) state.open else state.rows
    if (listed.isEmpty()) return
    WeekHouse(
        listed.map { row -> row.toJob(state.week?.days?.firstOrNull { it.date == row.date }?.condition) },
        state.picked,
        onTick = { viewModel.tick(it.key) },
        whoSees = house.seenBy,
        onAdd = viewModel::add,
        title = house.title,
        adding = state.busy == "add",
        enabled = online && state.unsure == null && (state.busy == null || state.busy == "add"),
        problem = state.partly.takeIf { house.added?.line == null } ?: state.problem?.takeIf { it.at == WeekPlace.House }?.words,
    )
}

private fun WeekRowDto.toJob(condition: String?) =
    WeekJob(
        key = id,
        title = title,
        why = reason,
        day = label,
        weather = weekWeather(condition),
        temperature = high?.let { "$it°" } ?: "–",
        weatherWords = condition,
        settled = state != "open",
        note = note ?: "Added".takeIf { state == "added" },
    )

/** The forecast's words ("Partly Cloudy") as a picture; null without one. */
private fun weekWeather(condition: String?): PantopusIcon? {
    val said = condition?.lowercase()?.takeIf { it.isNotBlank() } ?: return null
    return SKIES.firstOrNull { (words, _) -> words.any { it in said } }?.second ?: PantopusIcon.Sun
}

private val SKIES =
    listOf(
        listOf("thunder", "storm") to PantopusIcon.Zap,
        listOf("snow", "sleet", "ice", "flurr") to PantopusIcon.Snowflake,
        listOf("rain", "drizzle", "shower") to PantopusIcon.CloudRain,
        listOf("wind", "breez") to PantopusIcon.Wind,
        listOf("partly", "mostly sunny", "mostly clear") to PantopusIcon.CloudSun,
        listOf("cloud", "overcast", "fog", "mist", "haz") to PantopusIcon.Cloud,
    )

private val TONES = listOf(CareTone.Sky, CareTone.Amber, CareTone.Rose, CareTone.Home)

/** The same color wherever the person stands on the page. */
private fun List<WeekPersonDto>.dots(): List<PersonDot> =
    mapIndexedNotNull { index, person ->
        person.name.firstOrNull()?.let { PersonDot(it.uppercase(), TONES[(person.name.sumOf(Char::code) + index) % TONES.size]) }
    }

/** On a phone, what sends a message waits under the house as a list. */
@Composable
internal fun WeekList(
    state: YourWeekState,
    viewModel: YourWeekViewModel,
) = WeekThen(
    state.questions.map { one ->
        // A row has room for one circle: several people are the icon.
        val shown = one.people.takeIf { it.size == 1 || one.type == YourWeekViewModel.ASK_HOME }.orEmpty().take(1)
        WeekAsk(one.id, one.title, one.line.orEmpty(), shown.dots())
    },
    onAsk = { viewModel.openQuestion(it.key) },
    note = state.week?.questionsLine,
)

/** The question being asked now, with the exact words the other person gets. */
@Composable
internal fun WeekAsked(
    state: YourWeekState,
    question: WeekQuestionDto,
    online: Boolean,
    viewModel: YourWeekViewModel,
    routes: YourWeekRoutes,
) {
    val home = question.type == YourWeekViewModel.ASK_HOME
    val person = state.personFor(question).takeIf { home }
    val first = question.people.firstOrNull()?.name
    val after = state.questions.size - 1
    WeekQuestion(
        WeekAsk(
            question.id,
            question.title.forPerson(first, person),
            question.line.orEmpty(),
            (person?.let(::listOf) ?: question.people).dots(),
        ),
        question.actions.filter { it.isKnown(person) }.sortedByDescending { it.style == "filled" }.map { action ->
            { place ->
                val busy = state.busy == YourWeekViewModel.busyKey(question, action)
                CareButton(
                    if (busy) action.working else action.label.forPerson(first, person),
                    {
                        if (action.kind == YourWeekViewModel.OPEN) {
                            action.link?.let(routes.onOpenLink)
                        } else {
                            viewModel.answer(question, action)
                        }
                    },
                    place.testTag("week.${action.kind}"),
                    kind = if (action.style == "filled") CareButtonKind.Filled else CareButtonKind.Quiet,
                    // A page can be opened offline; nothing can be sent.
                    enabled = action.kind == YourWeekViewModel.OPEN || (online && state.unsure == null && (state.busy == null || busy)),
                    busy = busy,
                )
            }
        },
        after = if (after > 0) "$after more after this" else state.week?.questionsLine?.takeIf { state.week?.questions?.size == 1 },
        sentLabel = question.message?.label?.forPerson(first, person),
        sent = question.message?.text,
        choose =
            if (home && question.people.size > 1) {
                {
                    val people = question.people.map { it.userId to it.name }
                    WhoToAsk("Who to ask", people, person?.userId, enabled = !state.holds) { viewModel.choose(question.id, it) }
                }
            } else {
                null
            },
        problem = state.problem?.takeIf { it.at == WeekPlace.Question && it.about?.id == question.id }?.words,
        onSkip = viewModel::skip.takeIf { after > 0 && !state.holds },
    )
}

private val WeekActionDto.working: String get() = if (kind == YourWeekViewModel.MINE) "Saving…" else "Sending…"

private fun WeekActionDto.isKnown(person: WeekPersonDto?): Boolean =
    when (kind) {
        YourWeekViewModel.ACCEPT, YourWeekViewModel.DECLINE -> planId != null && requestIds.isNotEmpty()
        YourWeekViewModel.ASK -> person != null
        YourWeekViewModel.MINE -> true
        // Somebody new, a note, a price: looked at on the plan's own page.
        YourWeekViewModel.OPEN -> link?.let(DeepLinkRouter::canRoute) == true
        else -> false
    }

/** "Ask Sam to take the bins?" for whoever is chosen: the server writes it for the first person. */
private fun String.forPerson(
    first: String?,
    chosen: WeekPersonDto?,
): String {
    if (first.isNullOrBlank() || chosen == null || chosen.name == first) return this
    val found = Regex("(?<=^|\\s)${Regex.escape(first)}(?=$|[\\s:?,.])").find(this) ?: return this
    return replaceRange(found.range, chosen.name)
}

/** Whom to ask, when more than one person at home could do it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WhoToAsk(
    label: String,
    /** Each one's id and name. */
    people: List<Pair<String, String>>,
    chosen: String?,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
    FlowRow(
        modifier = Modifier.selectableGroup().testTag("week.who"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        people.forEach { (id, name) ->
            val on = id == chosen
            Row(
                modifier =
                    Modifier
                        .clip(CircleShape)
                        .background(if (on) PantopusColors.primary50 else PantopusColors.appSurface)
                        .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorderStrong, CircleShape)
                        .selectable(selected = on, enabled = enabled, role = Role.RadioButton) { onChoose(id) }
                        .heightIn(min = 48.dp)
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (on) PantopusIconImage(PantopusIcon.Check, null, size = 16.dp, strokeWidth = 2.5f, tint = PantopusColors.primary600)
                Text(name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            }
        }
    }
}

/** A thin week still has its days. */
@Composable
internal fun WeekDays(
    days: List<WeekDayDto>,
    routes: YourWeekRoutes,
) {
    if (days.isEmpty()) return
    CareRows(days, Modifier.testTag("week.days")) { day ->
        val sky = listOfNotNull(day.high?.let { "$it°" }, day.condition).joinToString(" · ")
        val only = day.has.singleOrNull()
        val number = day.date.takeLast(2).trimStart('0')
        val title = day.has.joinToString(", ") { it.title }.ifEmpty { sky.ifEmpty { "No forecast yet" } }
        CareRow(
            null,
            CareTone.Muted,
            if (largestText) "${day.label} $number. $title" else title,
            listOfNotNull(only?.line, sky).filter { it.isNotEmpty() }.joinToString(" · ").takeIf { day.has.isNotEmpty() },
            only?.link?.takeIf(DeepLinkRouter::canRoute)?.let { { routes.onOpenLink(it) } },
            Modifier.testTag("week.day.${day.date}"),
            leading = { WeekDate(day.label, number) },
        )
    }
}

@Composable
private fun WeekDate(
    label: String,
    number: String,
) = Column(modifier = Modifier.width(38.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Text(label, fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextMuted)
    Text(number, fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
}
