package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayRainCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayRainDateDto
import app.pantopus.android.data.api.models.crewday.CrewDayRouteDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

@Composable
@Suppress("LongParameterList")
internal fun CrewDayBoardSheets(
    sheet: CrewDayBoardSheet?,
    day: CrewDayDetailDto,
    route: CrewDayRouteDto?,
    viewModel: CrewDayBoardViewModel,
    actions: CrewDayBoardActions,
    onClose: () -> Unit,
) {
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    when (sheet) {
        null -> Unit
        CrewDayBoardSheet.Share -> CrewDayShareSheet(day, onPreview = { actions.onOpenInvitation(day.code) }, onClose)
        CrewDayBoardSheet.Confirm -> ConfirmSheet(day, busy, problem, viewModel, onClose)
        CrewDayBoardSheet.Move ->
            CrewDaySheet(
                "Move for rain",
                onClose,
                "crewDay.moveSheet",
                subhead = "The visit is off for every home until it picks a date or cancels free. Prices stay the same.",
            ) {
                val rain = day.onlyRainDate
                if (rain != null) {
                    RainMove(rain, day.rainCheck, busy == CrewDayBoardViewModel.MOVE, problem, viewModel::move)
                } else {
                    // A day from before the pilot can still move to other dates.
                    CrewDayDatesForm(
                        min = 2,
                        windowStart = day.windowStart,
                        windowEnd = day.windowEnd,
                        words = RAIN_NOTE,
                        submitLabel = "Send new dates",
                        busy = busy == CrewDayBoardViewModel.MOVE,
                        problem = problem,
                        onSubmit = viewModel::move,
                    )
                }
            }
        CrewDayBoardSheet.Message -> MessageSheet(busy, problem, viewModel::messageAll, onClose)
        CrewDayBoardSheet.Late -> {
            val date = route?.date ?: day.serviceDate
            LateSheet(day.runningLate?.choices.orEmpty(), busy, problem, { viewModel.runningLate(it, date) }, onClose)
        }
        CrewDayBoardSheet.Team -> TeamSheet(day, viewModel, busy, problem, onClose)
        CrewDayBoardSheet.Past -> PastCustomersSheet(viewModel, busy, problem, onClose)
        CrewDayBoardSheet.Cancel -> CancelSheet(day, busy, problem, viewModel::cancel, onClose)
    }
}

private const val RAIN_NOTE = "Rain is in the forecast."

/** Rain moves a day only to the rain date it had when it opened: nothing to choose, one line to add. */
@Composable
private fun RainMove(
    rain: CrewDayRainDateDto,
    check: CrewDayRainCheckDto?,
    busy: Boolean,
    problem: String?,
    onSend: (CrewDayDatesBody) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf(RAIN_NOTE) }
    CrewDayIconLine(PantopusIcon.CalendarDays, "${rain.dateText}, ${rain.windowText}")
    Text(
        "Each home says yes to this date by itself, or cancels free. Whoever doesn't answer isn't moved and owes nothing.",
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextStrong,
    )
    check?.takeUnless { it.free }?.text?.let { CrewDayCaution(it) }
    CrewDayField("A short note (optional)", note, { note = it }, lines = 2, max = 300)
    CrewDayProblem(problem)
    CrewDayButton(
        "Ask every home",
        {
            val date = CrewDayDateBody(rain.date, rain.windowStart, rain.windowEnd)
            onSend(CrewDayDatesBody(listOf(date), note.trim().ifEmpty { null }))
        },
        Modifier.testTag("crewDay.move.send"),
        busy = busy,
    )
}

@Composable
internal fun CheckCountButton(
    viewModel: CrewDayBoardViewModel,
    busy: String?,
) {
    CrewDayQuiet("Check the latest count before confirming the day.")
    CrewDayButton(
        "Check the day again",
        viewModel::readCount,
        Modifier.testTag("crewDay.confirm.read"),
        busy = busy == CrewDayBoardViewModel.COUNT,
        enabled = busy == null,
    )
}

@Composable
private fun ConfirmSheet(
    day: CrewDayDetailDto,
    busy: String?,
    problem: String?,
    viewModel: CrewDayBoardViewModel,
    onClose: () -> Unit,
) {
    val needsCount by viewModel.needsCount.collectAsStateWithLifecycle()
    if (needsCount && day.confirmHomes != null) {
        CrewDaySheet("Check the day", onClose, "crewDay.confirmSheet") {
            CrewDayProblem(problem)
            CheckCountButton(viewModel, busy)
            CrewDayButton("Back to the day", onClose, style = CrewDayButtonStyle.Secondary)
        }
        return
    }
    // A quiet refresh may change the count or projection underneath the open sheet.
    val count = day.confirmHomes
    val shown by rememberSaveable(day.id) { mutableStateOf(count) }
    val projected by rememberSaveable(day.id) { mutableStateOf(day.money?.projectedNetCents) }
    val changed = count != shown || projected != day.money?.projectedNetCents
    val title =
        when {
            day.confirmed -> "Day confirmed"
            count == null -> "Confirmation unavailable"
            changed -> "The day changed"
            else -> day.confirmWith?.title?.takeIf(String::isNotBlank) ?: "Go ahead with ${homes(count)}?"
        }
    CrewDaySheet(title, onClose, "crewDay.confirmSheet") {
        if (count == null || changed || problem != null) {
            CrewDayProblem(problem)
            if (problem == null) CrewDayQuiet(if (changed) "Check the day again before confirming." else day.state.title)
            CrewDayButton("Back to the day", onClose)
            return@CrewDaySheet
        }
        Text(
            "Each home keeps its agreed price. We'll tell the homes the day is on. It stays on even if one cancels.",
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextStrong,
        )
        day.money?.projectedNetCents?.let { CrewDayRows(listOf(CrewDayRowText("Projected for you", crewDollars(it), strong = true))) }
        day.confirmWith?.fixingText?.let { CrewDayQuiet(it) }
        CrewDayButton(
            "Confirm the day",
            { viewModel.confirm(day) },
            Modifier.testTag("crewDay.confirm.button"),
            busy = busy == CrewDayBoardViewModel.CONFIRM,
        )
        CrewDayButton("Keep waiting", onClose, style = CrewDayButtonStyle.Secondary)
    }
}

@Composable
private fun MessageSheet(
    busy: String?,
    problem: String?,
    onSend: (String) -> Unit,
    onClose: () -> Unit,
) {
    var text by rememberSaveable { mutableStateOf("We'll be on your street that day. We'll send an arrival time before we come.") }
    CrewDaySheet(
        "Message every home",
        onClose,
        "crewDay.messageAll",
        subhead = "Each home gets its own private message. Replies come back one by one.",
    ) {
        CrewDayField("Message", text, { text = it }, lines = 4, max = 1000)
        CrewDayProblem(problem)
        CrewDayButton("Send", { onSend(text) }, busy = busy == CrewDayBoardViewModel.MESSAGE, enabled = text.isNotBlank())
    }
}

@Composable
private fun TeamSheet(
    day: CrewDayDetailDto,
    viewModel: CrewDayBoardViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val team by viewModel.team.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf(day.assignedUserIds.orEmpty()) }
    CrewDaySheet(
        "Who works this route",
        onClose,
        "crewDay.team",
        subhead = "Only they see addresses and access instructions, from the evening before.",
    ) {
        val people = team
        if (people == null) {
            if (problem == null) {
                CrewDayQuiet("Loading your team…")
            } else {
                CrewDayButton("Try again", viewModel::loadTeam, style = CrewDayButtonStyle.Secondary)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                people.forEach { person ->
                    val on = person.id in picked
                    CrewDayChoice(on, { picked = if (on) picked - person.id else picked + person.id }, person.name, multiple = true)
                }
            }
        }
        CrewDayQuiet("With nobody picked, the business's owners and editors see them.")
        CrewDayProblem(problem)
        // Someone who left the team is left out, whoever put them on this route.
        val here = people.orEmpty().map { it.id }
        CrewDayButton(
            "Save",
            { viewModel.setTeam(picked.filter { it in here }) },
            busy = busy == CrewDayBoardViewModel.TEAM,
            enabled = people != null,
        )
    }
}

/** Calling the day off, in the server's words for what it does now. */
@Composable
private fun CancelSheet(
    day: CrewDayDetailDto,
    busy: String?,
    problem: String?,
    onCancel: (String) -> Unit,
    onClose: () -> Unit,
) {
    var why by rememberSaveable { mutableStateOf("") }
    CrewDaySheet("Call off this day?", onClose, "crewDay.cancel") {
        day.cancelText?.let { Text(it, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong) }
        CrewDayField("Why (optional)", why, { why = it }, lines = 2, max = 300)
        CrewDayProblem(problem)
        CrewDayButton(
            "Call it off",
            { onCancel(why) },
            Modifier.testTag("crewDay.cancel.button"),
            CrewDayButtonStyle.Danger,
            busy = busy == CrewDayBoardViewModel.CANCEL,
        )
        CrewDayButton("Keep the day", onClose, style = CrewDayButtonStyle.Secondary)
    }
}
