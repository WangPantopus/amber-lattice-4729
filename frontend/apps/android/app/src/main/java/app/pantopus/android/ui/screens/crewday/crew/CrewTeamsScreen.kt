package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewBarrierDto
import app.pantopus.android.data.api.models.crewday.CrewEquipmentDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** The crew's teams: who and what each has, its vehicles and equipment, and the barriers. */
@Composable
fun CrewTeamsScreen(
    onBack: () -> Unit,
    onOpenDay: (dayId: String) -> Unit,
    onSchedule: () -> Unit,
    viewModel: CrewTeamsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val inUse by viewModel.inUse.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var team by rememberSaveable { mutableStateOf<CrewTeamDraft?>(null) }
    var equipment by rememberSaveable { mutableStateOf<CrewEquipmentDraft?>(null) }
    var barrier by rememberSaveable { mutableStateOf<CrewBarrierDraft?>(null) }
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            team = null
            equipment = null
            barrier = null
            done.notice?.let(toast::success)
        }
    }
    CrewDayPage("Teams", onBack, state, viewModel::load, "crewDay.teams", toast, crew = true) { page ->
        CrewDayColumn {
            if (!page.on) {
                CrewDayCard { CrewDayQuiet("Teams aren't available here.") }
                return@CrewDayColumn
            }
            Teams(
                page,
                onChange = { one ->
                    viewModel.startOver()
                    team = one?.let(CrewTeamDraft::of) ?: CrewTeamDraft.new()
                },
                onSchedule = onSchedule,
            )
            WithoutTeam(page, onOpenDay)
            Equipment(page.equipment) { one ->
                viewModel.startOver()
                equipment = one?.let(CrewEquipmentDraft::of) ?: CrewEquipmentDraft.new()
            }
            Barriers(page.barriers) { one ->
                viewModel.startOver()
                barrier = one?.let(CrewBarrierDraft::of) ?: CrewBarrierDraft.new()
            }
        }
    }
    val page = state.loaded ?: return
    val steps = CrewSheetSteps(busy, problem, inUse)
    team?.let { draft -> TeamSheetFor(draft, page, steps, viewModel, onChange = { team = it }) }
    equipment?.let { draft -> EquipmentSheetFor(draft, steps, viewModel, onChange = { equipment = it }) }
    barrier?.let { draft -> BarrierSheetFor(draft, page, steps, viewModel, onChange = { barrier = it }) }
}

/** [onChange]: null closes it. */
@Composable
private fun TeamSheetFor(
    draft: CrewTeamDraft,
    page: CrewTeamsDto,
    steps: CrewSheetSteps,
    viewModel: CrewTeamsViewModel,
    onChange: (CrewTeamDraft?) -> Unit,
) = CrewPane {
    CrewTeamSheet(
        draft,
        page,
        steps,
        onChange = onChange,
        onSave = { viewModel.save(CrewTeamsViewModel.TEAMS, draft.id.takeIf { draft.updatedAt != null }, draft.body()) },
        onRemove = { viewModel.remove(CrewTeamsViewModel.TEAMS, draft.id) },
        onClose = { onChange(null) },
    )
}

@Composable
private fun EquipmentSheetFor(
    draft: CrewEquipmentDraft,
    steps: CrewSheetSteps,
    viewModel: CrewTeamsViewModel,
    onChange: (CrewEquipmentDraft?) -> Unit,
) = CrewPane {
    CrewEquipmentSheet(
        draft,
        steps,
        onChange = onChange,
        onSave = { viewModel.save(CrewTeamsViewModel.EQUIPMENT, draft.id.takeUnless { draft.isNew }, draft.body()) },
        onRemove = { viewModel.remove(CrewTeamsViewModel.EQUIPMENT, draft.id) },
        onClose = { onChange(null) },
    )
}

@Composable
private fun BarrierSheetFor(
    draft: CrewBarrierDraft,
    page: CrewTeamsDto,
    steps: CrewSheetSteps,
    viewModel: CrewTeamsViewModel,
    onChange: (CrewBarrierDraft?) -> Unit,
) = CrewPane {
    CrewBarrierSheet(
        draft,
        page,
        steps,
        onChange = onChange,
        onSave = { viewModel.save(CrewTeamsViewModel.BARRIERS, draft.id.takeUnless { draft.isNew }, draft.body()) },
        onRemove = { viewModel.remove(CrewTeamsViewModel.BARRIERS, draft.id) },
        onClose = { onChange(null) },
    )
}

/** A row that opens something: its first words, and what there is to know about it. */
@Composable
internal fun CrewOpenRow(
    title: String,
    onClick: () -> Unit,
    tag: String,
    lines: List<String> = emptyList(),
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1, Alignment.CenterVertically),
    ) {
        Text(title, style = PantopusTextStyle.body, color = PantopusColors.appText)
        lines.forEach { CrewDayQuiet(it) }
    }
}

@Composable
private fun Teams(
    page: CrewTeamsDto,
    onChange: (CrewTeamDto?) -> Unit,
    onSchedule: () -> Unit,
) {
    if (page.teams.isEmpty()) {
        CrewDayCard {
            CrewDayQuiet("Put people into teams, and each Crew Day belongs to one of them. Only that team's time closes.")
        }
    }
    page.teams.forEach { TeamCard(it, page, onChange) }
    CrewDayButton("Add a team", { onChange(null) }, Modifier.testTag("crewDay.teams.add"), icon = PantopusIcon.Plus)
    if (page.teams.isNotEmpty()) {
        CrewDayButton(
            "Each team's schedule",
            onSchedule,
            Modifier.testTag("crewDay.teams.schedule"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Calendar,
        )
    }
}

@Composable
private fun TeamCard(
    team: CrewTeamDto,
    page: CrewTeamsDto,
    onChange: (CrewTeamDto) -> Unit,
) {
    CrewDayCard(title = team.name, modifier = Modifier.testTag("crewDay.team")) {
        Text(
            team.people.joinToString { if (it.left) "${it.name} (no longer in the business)" else it.name }.ifEmpty { "Nobody yet" },
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
        )
        team.work.forEach { work ->
            // The date alone doesn't say which work: "Gutter cleaning: No end date".
            val icon = if (work.over) PantopusIcon.AlertCircle else PantopusIcon.Wrench
            CrewDayIconLine(icon, listOfNotNull(work.label, work.text).joinToString(": "))
        }
        val has = page.equipment.filter { it.id in team.equipmentIds }.joinToString { it.name }
        if (has.isNotEmpty()) CrewDayIconLine(PantopusIcon.Truck, has)
        team.needs.forEach { CrewDayIconLine(PantopusIcon.AlertCircle, it) }
        team.far?.text?.takeIf(String::isNotEmpty)?.let { CrewDayQuiet(it) }
        if (team.coming > 0) CrewDayQuiet("${team.coming} open ${if (team.coming == 1) "day" else "days"} ahead")
        CrewDayButton(
            "Edit ${team.name}",
            { onChange(team) },
            Modifier.testTag("crewDay.team.edit"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Pencil,
        )
    }
}

@Composable
private fun WithoutTeam(
    page: CrewTeamsDto,
    onOpenDay: (dayId: String) -> Unit,
) {
    if (page.withoutTeam.isEmpty()) return
    CrewDayCard(title = "Days without a team") {
        CrewDayQuiet("Each takes the whole business's time until somebody gives it a team.")
        page.withoutTeam.forEach { day -> CrewOpenRow("${day.dateText}, ${day.title}", { onOpenDay(day.id) }, "crewDay.teams.looseDay") }
    }
}

/** [onChange]: null, a new one. */
@Composable
private fun Equipment(
    all: List<CrewEquipmentDto>,
    onChange: (CrewEquipmentDto?) -> Unit,
) {
    CrewDayCard(title = "Vehicles and equipment", modifier = Modifier.testTag("crewDay.equipment")) {
        if (all.isEmpty()) CrewDayQuiet("None yet.")
        all.forEach { one -> CrewOpenRow(one.name, { onChange(one) }, "crewDay.equipment.row", listOf(line(one))) }
        CrewDayButton(
            "Add a vehicle or equipment",
            { onChange(null) },
            Modifier.testTag("crewDay.equipment.add"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Plus,
        )
    }
}

private fun line(one: CrewEquipmentDto): String {
    val kind = if (one.kind == "vehicle") "Vehicle" else "Equipment"
    val teams = listOfNotNull(one.teams.takeIf { it.isNotEmpty() }?.joinToString())
    val out =
        one.out.map { off ->
            off.to?.let { "out ${shortDay(off.from)} to ${shortDay(it)}" } ?: "out from ${shortDay(off.from)} until further notice"
        }
    return (listOf(kind) + teams + out).joinToString(". ")
}

/** [onChange]: null, a new one. */
@Composable
private fun Barriers(
    all: List<CrewBarrierDto>,
    onChange: (CrewBarrierDto?) -> Unit,
) {
    CrewDayCard(title = "Barriers", modifier = Modifier.testTag("crewDay.barriers")) {
        CrewDayQuiet("A river or a road where the way around takes longer. A home on the other side isn't in a day's area.")
        all.forEach { one -> CrewOpenRow(one.name, { onChange(one) }, "crewDay.barrier.row", listOf("Adds ${one.minutes} minutes")) }
        CrewDayButton(
            "Add a barrier",
            { onChange(null) },
            Modifier.testTag("crewDay.barrier.add"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Plus,
        )
    }
}
