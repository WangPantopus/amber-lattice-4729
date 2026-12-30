package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayAskDto
import app.pantopus.android.data.api.models.crewday.CrewDayDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.visit.CrewDayAskWords
import app.pantopus.android.ui.theme.Spacing

internal const val ASK_PHOTO = "ask_photo"
internal const val ASK_ADDRESS = "ask_address"
internal const val AGREE_DATE = "agree_date"
internal const val REFUSE_DATE = "refuse_date"
internal val ASK_SHEETS = setOf(ASK_PHOTO, AGREE_DATE, REFUSE_DATE)

/** What this crew asked the home, and another day the home asked for. */
@Composable
internal fun HomeAsks(
    home: CrewDayHomeDto,
    busy: String?,
    onEnd: (CrewDayAskDto) -> Unit,
    onSheet: (String) -> Unit,
) = home.asks.forEach { ask ->
    CrewDayCard(title = ask.title, modifier = Modifier.testTag("crewDay.homeAsk.${ask.kind}")) {
        CrewDayAskWords(ask)
        ask.actions.forEach { step ->
            val act: (() -> Unit)? =
                when (step.key) {
                    "end" -> ({ onEnd(ask) })
                    AGREE_DATE -> ({ onSheet(AGREE_DATE) })
                    "no" -> ({ onSheet(REFUSE_DATE) })
                    else -> null
                }
            act?.let {
                CrewDayButton(
                    step.label,
                    it,
                    Modifier.testTag("crewDay.homeAsk.${step.key}"),
                    crewDayButtonStyle(step.style),
                    busy = step.key == "end" && busy == "ask_end",
                    enabled = busy == null || (step.key == "end" && busy == "ask_end"),
                )
            }
        }
    }
}

private fun CrewDayHomeDto.dateAsk(): CrewDayAskDto? = asks.firstOrNull { ask -> ask.actions.any { it.key == AGREE_DATE } }

@Composable
internal fun AskSheet(
    step: String,
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val asked = home.dateAsk()
    when (step) {
        ASK_PHOTO -> AskPhotoSheet(working, problem, onClose) { viewModel.askHome(ASK_PHOTO, it) }
        AGREE_DATE ->
            asked?.let { ask ->
                AgreeSheet(home, ask, working, problem, onClose) { day, note -> viewModel.agreeDate(ask, day, note) }
            }
        REFUSE_DATE -> asked?.let { ask -> RefuseSheet(home, working, problem, onClose) { viewModel.refuseDate(ask, it) } }
    }
}

@Composable
private fun AskPhotoSheet(
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet("Ask for one more photo", onClose, "crewDay.askPhoto") {
        CrewDayField(
            "What should it show? (optional)",
            note,
            { note = it },
            placeholder = "The back gutter, from the ground.",
            lines = 2,
            max = MOST,
        )
        CrewDayQuiet("They can say no. Your time to answer goes on, and you can still quote without it.")
        CrewDayProblem(problem)
        CrewDayButton("Ask them", { onSend(note) }, Modifier.testTag("crewDay.askPhoto.send"), busy = working)
    }
}

/** A day and hours for a home that asked to move: one it named, or another one, which the home then decides on. */
@Composable
private fun AgreeSheet(
    home: CrewDayHomeDto,
    ask: CrewDayAskDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (CrewDayDateBody, String) -> Unit,
) {
    val first = ask.dates.firstOrNull()
    val usual = home.day?.let { it.windowStart to it.windowEnd } ?: ("08:00" to "14:00")
    var date by rememberSaveable { mutableStateOf(first?.date.orEmpty()) }
    var start by rememberSaveable { mutableStateOf(hoursIn(first?.part, usual).first) }
    var end by rememberSaveable { mutableStateOf(hoursIn(first?.part, usual).second) }
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet("Agree to a day", onClose, "crewDay.agreeDate", subhead = "The price and the work stay the same.") {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            ask.dates.forEach { named ->
                val pick = {
                    date = named.date
                    hoursIn(named.part, usual).let { (from, to) ->
                        start = from
                        end = to
                    }
                }
                CrewDayChoice(date == named.date, pick, named.dateText, detail = named.partText, enabled = !working)
            }
        }
        CrewDayDateField(if (ask.dates.any { it.date == date }) "Or another day" else "Another day", date, { date = it })
        CrewDayHours(start, end) { from, to ->
            start = from
            end = to
        }
        CrewDayField("A short note (optional)", note, { note = it }, lines = 2, max = MOST)
        CrewDayQuiet(
            "On a day and at a time they named, the visit can move at once. Otherwise they say yes first, and it stays until then.",
        )
        CrewDayProblem(problem)
        CrewDayButton(
            "Agree to ${dayWords(date).ifEmpty { "this day" }}",
            { onSend(CrewDayDateBody(date, start, end), note) },
            Modifier.testTag("crewDay.agreeDate.send"),
            busy = working,
            enabled = date.isNotEmpty() && start < end,
        )
    }
}

/** Hours in the part of the day a home named, starting from the day's usual ones. */
private fun hoursIn(
    part: String?,
    usual: Pair<String, String>,
): Pair<String, String> =
    when {
        part == "afternoon" && usual.first < NOON -> NOON to maxOf(usual.second, "16:00")
        part == "morning" && usual.first >= NOON -> "08:00" to NOON
        else -> usual
    }

@Composable
private fun RefuseSheet(
    home: CrewDayHomeDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet("Keep ${home.label}'s visit as it is?", onClose, "crewDay.refuseDate") {
        CrewDayQuiet("We tell them that you can't come another day. They can still cancel free.")
        CrewDayField("A short note (optional)", note, { note = it }, lines = 2, max = MOST)
        CrewDayProblem(problem)
        CrewDayButton("Keep the visit", { onSend(note) }, Modifier.testTag("crewDay.refuseDate.send"), busy = working)
    }
}

private const val NOON = "12:00"
private const val MOST = 300
