package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayDayTeamDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.theme.PantopusIcon

/** The team that goes, what it brings, and what is in its way. */
@Composable
internal fun CrewDayDayTeam(team: CrewDayDayTeamDto) {
    CrewDayCard(title = team.name, modifier = Modifier.testTag("crewDay.day.team")) {
        if (team.equipment.isNotEmpty()) CrewDayIconLine(PantopusIcon.Truck, team.equipment.joinToString { it.name })
        team.needs.forEach { CrewDayIconLine(PantopusIcon.AlertCircle, it) }
    }
}
