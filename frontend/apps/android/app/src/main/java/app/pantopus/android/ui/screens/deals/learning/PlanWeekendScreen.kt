@file:Suppress("PackageNaming", "MagicNumber")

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
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.ChoiceRow
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.work.CategoriesSheet
import app.pantopus.android.ui.screens.deals.work.time
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val KINDS = "kinds"
private const val SATURDAY = "Saturday"
private const val SUNDAY = "Sunday"

/** "Plan my weekend" (10A, drawing 74A), also to change a plan there is. */
@Composable
fun PlanWeekendScreen(
    routes: RepeatFormRoutes,
    viewModel: PlanWeekendViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var sheet by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(ui.openDeal) { ui.openDeal?.let(routes.onDeal) }
    CarePage(
        title = if (ui.saved) "Change preferences" else "Plan my weekend",
        onBack = routes.onBack,
        modifier = Modifier.testTag("plan.page"),
    ) {
        val refused = ui.refused
        when {
            refused != null ->
                DealSaid(
                    refused.words,
                    Modifier.testTag("plan.refused"),
                    action =
                        if (refused.existing != null) {
                            DealAction("Open it", { routes.onDeal(refused.existing) }, tag = "plan.existing")
                        } else {
                            DealAction("Back", routes.onBack, tag = "plan.back")
                        },
                )
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 6)
            else -> PlanForm(ui, online, viewModel, routes) { sheet = it }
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
        SATURDAY, SUNDAY -> {
            val first = sheet == SATURDAY
            DaySheet(
                sheet.orEmpty(),
                if (first) draft.saturday else draft.sunday,
                onSave = {
                    sheet = null
                    viewModel.change(if (first) draft.copy(saturday = it) else draft.copy(sunday = it))
                },
                onClose = { sheet = null },
            )
        }
    }
}

@Composable
private fun PlanForm(
    ui: PlanWeekendUi,
    online: Boolean,
    viewModel: PlanWeekendViewModel,
    routes: RepeatFormRoutes,
    onSheet: (String) -> Unit,
) {
    if (ui.noHome) {
        DealCard(
            "Add your home to plan near it.",
            "The distance is counted from your home. Nobody sees it.",
            Modifier.testTag("plan.noHome"),
            tone = DealTone.Warn,
            onClick = routes.onAddHome,
        )
    }
    ui.taken?.let { said ->
        DealSaid(
            said.words,
            Modifier.testTag("plan.taken"),
            action = said.existing?.let { DealAction("Open it", { routes.onDeal(it) }, tag = "plan.existing") },
        )
    }
    val onPreference = rememberPreferenceTrip(routes.onPreference, viewModel::returned)
    DealGroup {
        DealHeading("How much do you want to earn?")
        PlanRows(ui, viewModel, onSheet)
        listOf(PlanDraft.WEEKEND, "windows", "categories").mapNotNull(ui::problem).forEach {
            DealProblem(it, Modifier.testTag("plan.problem"))
        }
        UsedHere(ui.reading.read?.uses.orEmpty(), "categories", onPreference)
    }
    DealCard("Suggest a schedule", "Include fees, your travel allowance and supplies. Ask before booking each job.")
    ReadBackWords(ui.reading, ui.draft.wrong().isNotEmpty(), viewModel::readAgain, routes.onDeal, viewModel::reload)
    FormButton(
        DealAction(
            if (ui.saved) "Save and plan again" else "Build my weekend",
            viewModel::build,
            enabled = ui.canBuild,
            busy = ui.busy,
            tag = "plan.build",
        ),
        ui.trouble,
        online,
        routes.onDeal,
        viewModel::reload,
    )
    CareTextAction("Not now", routes.onBack, Modifier.fillMaxWidth().testTag("plan.notNow"), enabled = !ui.busy)
}

@Composable
private fun PlanRows(
    ui: PlanWeekendUi,
    viewModel: PlanWeekendViewModel,
    onSheet: (String) -> Unit,
) {
    val draft = ui.draft
    val change = viewModel::change
    DealRowsCard(
        rows =
            listOf(
                {
                    DollarsRow(
                        "Target after costs",
                        draft.target,
                        ui.problem(PlanDraft.TARGET),
                        "plan.target",
                        placeholder = "$",
                    ) { change(draft.copy(target = it)) }
                },
                { ChoiceRow("Weekend", ui.weekends, draft.weekend.orEmpty(), "plan.weekend") { change(draft.copy(weekend = it)) } },
                { DealRow(SATURDAY, draft.saturday.words(), Modifier.testTag("plan.saturday"), onClick = { onSheet(SATURDAY) }) },
                { DealRow(SUNDAY, draft.sunday.words(), Modifier.testTag("plan.sunday"), onClick = { onSheet(SUNDAY) }) },
                {
                    DealRow(
                        "Categories",
                        draft.categories.joinToString(" · ").ifEmpty { "Choose" },
                        Modifier.testTag("plan.categories"),
                        onClick = { onSheet(KINDS) },
                    )
                },
                {
                    CountRow("Distance, up to", draft.radius, "miles", ui.problem("radius_miles").takeIf { !ui.noHome }, "plan.radius") {
                        change(draft.copy(radius = it))
                    }
                },
                {
                    DollarsRow("Minimum net rate, by the hour", draft.rate, ui.problem("min_net_cents_per_hour"), "plan.rate") {
                        change(draft.copy(rate = it))
                    }
                },
                {
                    CountRow("Between jobs, at least", draft.buffer, "min", ui.problem("buffer_minutes"), "plan.buffer") {
                        change(draft.copy(buffer = it))
                    }
                },
                { CountRow("Maximum jobs", draft.most, "", ui.problem(PlanDraft.MOST), "plan.most") { change(draft.copy(most = it)) } },
                {
                    CountRow("Round-trip time allowance", draft.trip, "min", ui.problem("trip_minutes"), "plan.trip") {
                        change(draft.copy(trip = it))
                    }
                },
                {
                    DollarsRow("Cost per mile", draft.perMile, ui.problem("cents_per_mile"), "plan.perMile") {
                        change(draft.copy(perMile = it))
                    }
                },
            ),
    )
}

@Composable
@Suppress("LongParameterList")
private fun CountRow(
    label: String,
    value: String,
    unit: String,
    problem: String?,
    tag: String,
    onChange: (String) -> Unit,
) = DealNumberRow(label, value, { onChange(it.digits(3)) }, after = unit, placeholder = "0", problem = problem, tag = tag)

private val HOUR = DateTimeFormatter.ofPattern("h a", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val WIRE = DateTimeFormatter.ofPattern("HH:mm", Locale.US)

private fun String.clock(): String = time().let { it.format(if (it.minute == 0) HOUR else CLOCK) }

/** "9 AM–5 PM" */
private fun PlanDay.words(): String = if (on) "${from.clock()}–${to.clock()}" else "Not this day"

private const val SAVE = "save"
private const val FROM = "from"
private const val TO = "to"

/** One of the two days: whether, and between which hours. */
@Composable
private fun DaySheet(
    name: String,
    chosen: PlanDay,
    onSave: (PlanDay) -> Unit,
    onClose: () -> Unit,
) {
    var day by remember { mutableStateOf(chosen) }
    var picking by remember { mutableStateOf<String?>(null) }
    val wrong = day.on && day.from >= day.to
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.CalendarClock,
                tone = CareTone.Sky,
                title = name,
                primary = DecisionButton("Save", SAVE, enabled = !wrong),
                quiet = listOf(DecisionButton("Not now", "close")),
            ),
        onButton = { if (it.key == SAVE) onSave(day) else onClose() },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                DealChoice(
                    "I can work on $name",
                    null,
                    chosen = day.on,
                    onChoose = { day = day.copy(on = !day.on) },
                    modifier = Modifier.testTag("plan.day.on"),
                    kind = ChoiceKind.Toggle,
                )
                if (day.on) {
                    DealRowsCard(
                        rows =
                            listOf(
                                { DealRow("From", day.from.clock(), Modifier.testTag("plan.day.from"), onClick = { picking = FROM }) },
                                { DealRow("Until", day.to.clock(), Modifier.testTag("plan.day.to"), onClick = { picking = TO }) },
                            ),
                    )
                }
                if (wrong) DealProblem("A day has to end after it starts.")
            }
        },
    )
    picking?.let { side ->
        TimeOnlyPickerDialog(
            initial = (if (side == FROM) day.from else day.to).time(),
            onSelect = { time ->
                val said = time.format(WIRE)
                day = if (side == FROM) day.copy(from = said) else day.copy(to = said)
                picking = null
            },
            onDismiss = { picking = null },
        )
    }
}
