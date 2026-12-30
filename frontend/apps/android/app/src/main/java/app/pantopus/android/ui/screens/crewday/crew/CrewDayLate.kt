package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle

/** Refused: the crew would arrive after the hours this home agreed to. */
internal const val OUTSIDE_WINDOW = "OUTSIDE_WINDOW"

/** Homes a late crew can't reach in the hours they agreed to; [text] is null where the page already says why. */
data class CrewDayOutOfReach(
    val text: String?,
    val homeIds: List<String>,
)

/** Each of those homes with the way to offer it another day. It stays as it is until it says yes, and goes from here once it was asked. */
@Composable
internal fun OutOfReach(
    day: CrewDayDetailDto,
    viewModel: CrewDayBoardViewModel,
    actions: CrewDayBoardActions,
) {
    val late by viewModel.outOfReach.collectAsStateWithLifecycle()
    val now = late ?: return
    val homes = day.everyHome().filter { it.id in now.homeIds && it.has(NEW_TIME) && it.state.group != ASKED }
    if (homes.isEmpty()) return
    CrewDayCard(title = "Too late for the agreed hours", modifier = Modifier.testTag("crewDay.outOfReach")) {
        now.text?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        homes.forEach { home ->
            Text(home.address?.line ?: home.label, style = smallBold, color = PantopusColors.appText)
            CrewDayButton(
                "Offer another day",
                { actions.onOpenHome(home.id, NEW_TIME) },
                Modifier.testTag("crewDay.outOfReach.${home.id}"),
                CrewDayButtonStyle.Secondary,
                PantopusIcon.CalendarClock,
            )
        }
    }
}

private fun CrewDayDetailDto.everyHome(): List<CrewDayHomeDto> =
    (routes.flatMap { it.stops + it.offRoute } + groups.flatMap { it.homes }).distinctBy { it.id }

internal const val NEW_TIME = "new_time"

/** The group of a home that has dates to pick from. */
private const val ASKED = "waiting"
