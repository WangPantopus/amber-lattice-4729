@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.AT_THE_SAME_PRICE
import app.pantopus.android.ui.screens.deals.ChoiceRow
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.handle.TIMES
import app.pantopus.android.ui.screens.deals.work.CategoriesSheet
import app.pantopus.android.ui.screens.deals.work.WindowEditor
import app.pantopus.android.ui.screens.deals.work.time
import app.pantopus.android.ui.screens.deals.work.windowWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.format.DateTimeFormatter

/** Where these forms lead. */
class RepeatFormRoutes(
    val onBack: () -> Unit,
    /** What was just turned on or changed: its own page, in place of the form. */
    val onDeal: (dealId: String) -> Unit,
    val onPreference: (memoryId: String) -> Unit,
    val onAddHome: () -> Unit,
)

private val PRIORITIES = listOf("best_value" to "Best value", "lowest_cost" to "Lowest cost", "soonest" to "Soonest")

/** "Repeat for new tasks" (70C, 70D). */
@Composable
fun RepeatTasksScreen(
    routes: RepeatFormRoutes,
    viewModel: RepeatTasksViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var sheet by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(ui.openDeal) { ui.openDeal?.let(routes.onDeal) }
    CarePage(
        title = if (ui.saved) "Change what repeats" else "Repeat for new tasks",
        onBack = routes.onBack,
        modifier = Modifier.testTag("repeatTasks.page"),
    ) {
        when {
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 6)
            else -> RepeatTasksForm(ui, online, viewModel, routes) { sheet = it }
        }
    }
    val draft = ui.draft
    when (sheet) {
        KINDS ->
            CategoriesSheet(
                draft.categories,
                onSave = {
                    sheet = null
                    viewModel.change(draft.copy(categories = it))
                },
                onClose = { sheet = null },
            )
        HOURS ->
            HoursSheet(
                draft.windows,
                onSave = {
                    sheet = null
                    viewModel.change(draft.copy(windows = it))
                },
                onClose = { sheet = null },
            )
    }
}

private const val KINDS = "kinds"
private const val HOURS = "hours"

@Composable
private fun RepeatTasksForm(
    ui: RepeatTasksUi,
    online: Boolean,
    viewModel: RepeatTasksViewModel,
    routes: RepeatFormRoutes,
    onSheet: (String) -> Unit,
) {
    val draft = ui.draft
    DealGroup {
        DealHeading("Which of your new tasks?")
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealRow(
                            "For",
                            draft.categories.joinToString(" · ").ifEmpty { "Choose" },
                            Modifier.testTag("repeatTasks.categories"),
                            onClick = { onSheet(KINDS) },
                        )
                    },
                    {
                        DealRow(
                            "Only at these hours",
                            draft.windows.joinToString("\n", transform = ::windowWords).ifEmpty { "Any" },
                            Modifier.testTag("repeatTasks.hours"),
                            onClick = { onSheet(HOURS) },
                        )
                    },
                    {
                        DealNumberRow(
                            "Max total, with fees",
                            draft.limit,
                            { viewModel.change(draft.copy(limit = cleanDollars(it))) },
                            before = "$",
                            decimal = true,
                            problem = ui.problem("limit_cents"),
                            tag = "repeatTasks.limit",
                        )
                    },
                ),
        )
        listOf("repeat.categories", "repeat.windows").mapNotNull { ui.problem(it) }.forEach {
            DealProblem(it, Modifier.testTag("repeatTasks.problem"))
        }
        DealNote("For each task. Only you see it.")
    }
    WhatMatters(ui, viewModel, routes)
    DealHeading("How it repeats")
    RepeatFields(
        RepeatRole.Poster,
        draft.repeat,
        { viewModel.change(draft.copy(repeat = it)) },
        ui.reading.read?.problems.orEmpty(),
        always = true,
    )
    ReadBackWords(ui.reading, draft.wrong().isNotEmpty(), viewModel::readAgain, routes.onDeal, viewModel::reload)
    FormButton(
        DealAction(
            if (ui.saved) "Save" else "Start repeating",
            viewModel::start,
            enabled = ui.canStart,
            busy = ui.busy,
            tag = "repeatTasks.start",
        ),
        ui.trouble,
        online,
        routes.onDeal,
        viewModel::reload,
    )
    CareTextAction("Not now", routes.onBack, Modifier.fillMaxWidth().testTag("repeatTasks.notNow"), enabled = !ui.busy)
}

/** What makes one bid better than another, and which part of the day goes first among equal ones. */
@Composable
private fun WhatMatters(
    ui: RepeatTasksUi,
    viewModel: RepeatTasksViewModel,
    routes: RepeatFormRoutes,
) {
    val draft = ui.draft
    DealGroup {
        DealLabel("What matters most")
        DealSegments(PRIORITIES, draft.priority, { viewModel.change(draft.copy(priority = it)) }, tag = "repeatTasks.priority")
        DealRowsCard(
            rows =
                listOf(
                    {
                        ChoiceRow(AT_THE_SAME_PRICE, TIMES, ui.preferShown, "repeatTasks.preferTime") {
                            viewModel.change(draft.copy(preferTime = it, preferSaid = true))
                        }
                    },
                ),
        )
        UsedHere(ui.reading.read?.uses.orEmpty(), "prefer_time", rememberPreferenceTrip(routes.onPreference, viewModel::returned))
    }
}

private const val MOST_WINDOWS = 7
private const val SAVE = "save"
private const val ANY = "any"

/** Which time of which window is being picked. */
private const val FROM = 'f'

/** Days and hours; none is any hour. */
@Composable
private fun HoursSheet(
    chosen: List<DealWindowDto>,
    onSave: (List<DealWindowDto>) -> Unit,
    onClose: () -> Unit,
) {
    var windows by remember { mutableStateOf(chosen.ifEmpty { listOf(DealWindowDto(listOf(6), "09:00", "17:00")) }) }
    var picking by remember { mutableStateOf<Pair<Int, Char>?>(null) }
    val wrong = windows.any { it.from >= it.to || it.days.isEmpty() }
    val set: (
        Int,
        DealWindowDto,
    ) -> Unit = { at, changed -> windows = windows.mapIndexed { index, one -> if (index == at) changed else one } }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.CalendarClock,
                tone = CareTone.Sky,
                title = "Only at these hours",
                primary = DecisionButton("Save", SAVE, enabled = !wrong),
                quiet = listOf(DecisionButton("Any hours", ANY)),
            ),
        onButton = { onSave(if (it.key == SAVE) windows else emptyList()) },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                windows.forEachIndexed { index, window ->
                    WindowEditor(
                        index,
                        window,
                        canRemove = windows.size > 1,
                        onChange = { set(index, it) },
                        onRemove = { windows = windows.filterIndexed { at, _ -> at != index } },
                        onPick = { side -> picking = index to side },
                    )
                }
                if (windows.size < MOST_WINDOWS) {
                    CareTextAction(
                        "Add another time",
                        { windows = windows + DealWindowDto(listOf(1, 2, 3, 4, 5), "18:00", "20:00") },
                        Modifier.testTag("work.addWindow"),
                    )
                }
            }
        },
    )
    picking?.let { (index, side) ->
        val window = windows.getOrNull(index) ?: return@let
        TimeOnlyPickerDialog(
            initial = (if (side == FROM) window.from else window.to).time(),
            onSelect = { time ->
                val said = time.format(DateTimeFormatter.ofPattern("HH:mm"))
                set(index, if (side == FROM) window.copy(from = said) else window.copy(to = said))
                picking = null
            },
            onDismiss = { picking = null },
        )
    }
}
