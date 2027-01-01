package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.theme.Spacing

/** Who goes: the team, and what of its vehicles and equipment comes along that day. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun CrewDayFormTeam(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val page = ui.teams ?: return
    val refused = viewModel.refusedHere(CrewDayEditorViewModel.TEAM_FIELD)
    Column(Modifier.bringIntoViewRequester(rememberPlace(refused))) {
        CrewSheetHeading("Who goes")
        CrewDayProblem(refused?.text)
    }
    if (ui.replacingTeam || page.teams.size > 1 || ui.team == null) {
        Column(
            modifier = Modifier.selectableGroup().testTag("crewDay.form.team"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            page.teams.forEach { team ->
                CrewDayChoice(
                    ui.team?.id == team.id,
                    { viewModel.pickTeam(team.id) },
                    team.name,
                    detail = team.people.joinToString { it.name }.ifEmpty { null },
                )
            }
        }
    }
    val has = page.equipment.filter { ui.team?.equipmentIds?.contains(it.id) == true }
    if (has.isEmpty()) return
    CrewSheetHeading("Vehicles and equipment for this day")
    has.forEach { one ->
        val brought = ui.form.equipmentIds?.contains(one.id) ?: true
        CrewDayChoice(brought, { viewModel.toggleEquipment(one.id) }, one.name, multiple = true)
    }
}
