package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayLateChoiceDto
import app.pantopus.android.data.api.models.crewday.CrewDayLateHomeDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayNext
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** "On our way" outside the hours a home agreed to, too early or too late: it was asked whether that is fine, or it can't be. */
internal const val HOME_ASKED = "HOME_ASKED"
private const val OUTSIDE_WINDOW = "OUTSIDE_WINDOW"
internal const val NEW_TIME = "new_time"
private const val RELEASE = "release"
private const val CANNOT = "cannot"
private const val SAME_PRESS_CHECK_MS = 15_000L

/** The group of a home that has dates to pick from. */
private const val PICKING = "waiting"

/** Refused, and the home can be offered another day. A crew that is only too early waits. */
internal val NetworkError.offersAnotherDay: Boolean get() = crewDayCode == OUTSIDE_WINDOW && crewDayNext == NEW_TIME

/** Homes a late crew can't reach today; [text] is null where the page already says why. */
data class CrewDayOutOfReach(
    val text: String?,
    val homes: List<CrewDayLateHomeDto>,
)

internal fun List<CrewDayLateHomeDto>.outOfReach(): List<CrewDayLateHomeDto> = filter { it.kind == CANNOT }

private val USUAL = listOf(15, 30, 60, 90)

/** Each delay with what it does, before it is tapped: who hears it, who is asked first, and who can't be reached today. */
@Composable
internal fun LateSheet(
    choices: List<CrewDayLateChoiceDto>,
    busy: String?,
    problem: String?,
    onLate: (Int) -> Unit,
    onClose: () -> Unit,
) {
    CrewDaySheet("Running late", onClose, "crewDay.late", subhead = "Every home still waiting on this route hears about it.") {
        choices.ifEmpty { USUAL.map { CrewDayLateChoiceDto(it) } }.forEach { choice ->
            val key = "${CrewDayBoardViewModel.LATE}${choice.minutes}"
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayButton(
                    "${choice.minutes} minutes",
                    { onLate(choice.minutes) },
                    Modifier.testTag("crewDay.late.${choice.minutes}"),
                    CrewDayButtonStyle.Secondary,
                    busy = busy == key,
                    enabled = busy == null || busy == key,
                )
                choice.text?.let { CrewDayQuiet(it) }
            }
        }
        CrewDayProblem(problem)
    }
}

/**
 * Nobody knows whether every home was told, and nobody else finishes it: that stays on the page. The same press goes with it only for a
 * while, and only where the server does one press once; else the homes would be moved twice, or a new delay would reach nobody.
 */
@Composable
private fun LateUnheard(
    day: CrewDayDetailDto,
    viewModel: CrewDayBoardViewModel,
) {
    val unheard by viewModel.lateUnheard.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val late = unheard?.takeIf { said -> day.routes.any { it.date == said.date && it.done < it.total } } ?: return
    val same by produceState(late.isSamePress(), late) {
        // Another late one than the last: it starts anew.
        value = late.isSamePress()
        while (value) {
            delay(SAME_PRESS_CHECK_MS)
            value = late.isSamePress()
        }
    }
    val again = same && day.onceNumbers
    val look = if (again) "" else " Look at the homes' times before you say it again."
    CrewDayStateCard(
        "warn",
        "No answer yet",
        "You said that you're ${late.minutes} minutes late, and we didn't hear back. Some homes may not know yet.$look",
        Modifier.testTag("crewDay.late.unheard"),
    ) {
        if (again) {
            CrewDayButton(
                "Say ${late.minutes} minutes again",
                viewModel::lateAgain,
                Modifier.testTag("crewDay.late.again"),
                CrewDayButtonStyle.Secondary,
                busy = busy == "${CrewDayBoardViewModel.LATE}${late.minutes}",
                enabled = busy == null,
            )
        }
    }
}

/** Each of those homes with the way to offer it another day. Its visit stays until it says yes, and it goes from here once it was asked. */
@Composable
internal fun OutOfReach(
    day: CrewDayDetailDto,
    viewModel: CrewDayBoardViewModel,
    actions: CrewDayBoardActions,
) {
    LateUnheard(day, viewModel)
    val late by viewModel.outOfReach.collectAsStateWithLifecycle()
    val now = late ?: return
    val page = day.everyHome()
    val homes =
        now.homes.mapNotNull { said ->
            page.firstOrNull { it.id == said.id && it.has(NEW_TIME) && it.state.group != PICKING }?.let { it to said.text }
        }
    if (homes.isEmpty()) return
    CrewDayCard(title = "Out of reach today", modifier = Modifier.testTag("crewDay.outOfReach")) {
        now.text?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        homes.forEach { (home, why) ->
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(listOfNotNull(home.label, home.address?.line).joinToString(", "), style = smallBold, color = PantopusColors.appText)
                why?.let { CrewDayQuiet(it) }
                CrewDayButton(
                    "Offer another day",
                    { actions.onOpenHome(home.id, NEW_TIME) },
                    Modifier.testTag("crewDay.outOfReach.${home.id}"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.CalendarClock,
                )
                if (home.has(RELEASE)) {
                    CrewDayButton("Release this home", { actions.onOpenHome(home.id, RELEASE) }, style = CrewDayButtonStyle.Quiet)
                }
            }
        }
    }
}

private fun CrewDayDetailDto.everyHome(): List<CrewDayHomeDto> =
    (routes.flatMap { it.stops + it.offRoute } + groups.flatMap { it.homes }).distinctBy { it.id }
