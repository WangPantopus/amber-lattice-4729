package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayReadyGroupDto
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors

/** Homes that reserved and are ready for this crew's offer. Who they are is said once the day is open. */
@Composable
internal fun GroupToAnswer(
    check: CrewDayCalendarCheckDto,
    now: CrewDayReadyGroupDto,
    busy: String?,
    problem: String?,
    /** The yes was heard, and somebody at Pantopus is still missing. */
    heard: String?,
    viewModel: CrewDayCalendarViewModel,
    onDecline: () -> Unit,
) {
    val read by viewModel.readGroup.collectAsStateWithLifecycle()
    // The page looks again by itself: another group must not slip in under the button.
    val changed = read != null && read != now
    val group = read ?: now
    Column(modifier = Modifier.fillMaxSize()) {
        // Read again, it starts at its own top.
        key(group) {
            CrewDayColumn(modifier = Modifier.weight(1f)) { Group(check, group) }
        }
        CrewDayBottomBar {
            if (changed) {
                CrewDayProblem("The group changed while you looked. Read how it stands now before you answer.")
                CrewDayButton("Read it again", viewModel::readAgain, Modifier.testTag("crewDay.group.again"))
            } else {
                CrewDayProblem(problem)
                DutyNotice(heard)
                Answers(group, check.canConfirm, busy, viewModel, onDecline)
            }
        }
    }
}

@Composable
private fun Group(
    check: CrewDayCalendarCheckDto,
    group: CrewDayReadyGroupDto,
) {
    CrewDayStateCard("info", group.title, group.text, deadline = group.short?.untilText ?: group.answerByText)
    group.changedText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
    CrewDayCard(title = "The work") {
        CrewDayRows(group.work.map { CrewDayRowText(it.label, if (it.homes == 1) "1 home" else "${it.homes} homes") }, lined = true)
        group.minutesText?.let { CrewDayQuiet(it) }
    }
    if (group.totalCents != null || group.netText != null) {
        CrewDayCard(title = "About the money") {
            CrewDayRows(
                listOfNotNull(
                    group.totalCents?.let { CrewDayRowText("Homes pay", crewDollars(it)) },
                    group.netCents?.let { CrewDayRowText("Left for you", crewDollars(it)) },
                ),
            )
            group.netText?.takeIf { group.netCents == null }?.let { CrewDayQuiet(it) }
        }
    }
    CrewDayCard(title = "${check.offer.dateText}, ${check.offer.windowText}") {
        if (check.jobs.isEmpty()) {
            CrewDayQuiet("Nothing else is on your Pantopus calendar that day.")
        } else {
            CrewDayRows(check.jobs.map { CrewDayRowText(it.what, it.timeText) }, lined = true)
        }
        check.text?.let { if (check.canConfirm) CrewDayQuiet(it) else CrewDayCaution(it) }
    }
    val whose = if (group.stops == 1) "this home on it. Its card is" else "these homes on it. Their cards are"
    CrewDayQuiet("Saying yes opens the day with $whose held 24 to 48 hours before.")
}

@Composable
private fun Answers(
    group: CrewDayReadyGroupDto,
    /** Nothing else stands at that time. */
    free: Boolean,
    busy: String?,
    viewModel: CrewDayCalendarViewModel,
    onDecline: () -> Unit,
) {
    val fewer = group.can.guarantee
    if (free && (group.can.accept || fewer)) {
        CrewDayButton(
            when {
                !fewer -> "Yes, I come"
                group.stops == 1 -> "Come for 1 home"
                else -> "Come for ${group.stops} homes"
            },
            { viewModel.come(fewer) },
            Modifier.testTag("crewDay.group.yes"),
            busy = busy == CrewDayCalendarViewModel.OPENED,
        )
    }
    if (group.can.decline) {
        CrewDayButton(
            if (fewer) "Let it go" else "I can't come",
            onDecline,
            Modifier.testTag("crewDay.group.no"),
            CrewDayButtonStyle.Secondary,
            enabled = busy == null,
        )
    }
}
