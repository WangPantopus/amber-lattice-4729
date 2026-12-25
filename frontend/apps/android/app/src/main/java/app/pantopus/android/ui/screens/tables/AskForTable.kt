package app.pantopus.android.ui.screens.tables

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.tables.PlanTableRowDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.plans.components.PlanChoice
import app.pantopus.android.ui.screens.plans.components.PlanChoiceGroup
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val NEXT = "next"
private const val ASK = "ask"
private const val CHANGE = "change"
private const val CLOSE = "close"
private const val OTHER = "other"
private const val MAYBE_ASKED = "We don't know yet if they were asked. Try again: they can't be asked twice."
private const val OFFLINE = "You're offline. No one is asked."
private val WHEN = DateTimeFormatter.ofPattern("EEEE, MMM d 'at' h:mm a", Locale.US)

/** On a café's page: nothing at all unless this person may ask it now. */
@Composable
fun AskForTable(
    businessId: String,
    name: String,
    onAsked: (requestId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: AskForTableViewModel = hiltViewModel(key = "table.ask.$businessId"),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(businessId) { viewModel.about(businessId) }
    LaunchedEffect(ui.askedId) {
        ui.askedId?.let {
            viewModel.askedOpened()
            onAsked(it)
        }
    }
    if (ui.places.isEmpty()) return
    CareButton(
        "Ask for a table",
        viewModel::open,
        modifier.padding(top = Spacing.s3).fillMaxWidth().testTag("businessProfile.askTable"),
        kind = CareButtonKind.Outlined,
        icon = PantopusIcon.Utensils,
    )
    AskSheet(ui, name, online, viewModel)
}

/**
 * The host's own plan page: how a table at the café it meets at stands, in one quiet row (contract 15, section 6.7). It
 * opens the table's page, or the sheet with everything filled in; nothing goes to the café before the last tap.
 */
@Composable
fun PlanTableRow(
    row: PlanTableRowDto?,
    onOpenTable: (requestId: String) -> Unit,
) {
    val ask = row?.ask
    val request = (row?.link?.let(DeepLinkRouter::resolveString) as? DeepLinkRouter.Destination.Table)?.requestId
    if (row == null || (request == null && ask == null)) return
    val viewModel: AskForTableViewModel = hiltViewModel(key = "table.plan.${ask?.planId}.${ask?.businessId}")
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.askedId) {
        ui.askedId?.let {
            viewModel.askedOpened()
            onOpenTable(it)
        }
    }
    CareCard {
        CareRow(
            PantopusIcon.Utensils,
            CareTone.Muted,
            row.title,
            row.line,
            { if (request != null) onOpenTable(request) else ask?.let(viewModel::openFor) },
            Modifier.testTag("plan.table.${row.state}"),
            plainIcon = true,
        )
    }
    if (ask != null) AskSheet(ui, ask.businessName, online, viewModel)
}

@Composable
private fun AskSheet(
    ui: AskForTableUi,
    name: String,
    online: Boolean,
    viewModel: AskForTableViewModel,
) {
    if (!ui.open) return
    val step = ui.step
    // From the plan's own row everything is known: what the café sees comes next, and no form before it.
    val opening = step == null && ui.busy && ui.fromPlan
    val shown =
        when {
            opening -> openingUi(name)
            step == null -> whenUi(ui, name, online)
            else -> stepUi(ui, step, name, online)
        }
    DecisionSheet(
        shown,
        onButton = { button ->
            when (button.key) {
                NEXT -> viewModel.next()
                ASK -> viewModel.send()
                CHANGE -> viewModel.change()
                CLOSE -> viewModel.close()
            }
        },
        onClose = viewModel::close,
        picture =
            when {
                opening -> ({ Opening() })
                step == null -> ({ When(ui, viewModel) })
                else -> null
            },
    )
}

private fun openingUi(name: String) = DecisionUi(PantopusIcon.Utensils, CareTone.Sky, "Ask $name for a table")

@Composable
private fun Opening() =
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        repeat(2) { Shimmer(width = 260.dp, height = 20.dp) }
        Shimmer(width = 320.dp, height = 52.dp, cornerRadius = 14.dp, modifier = Modifier.fillMaxWidth())
    }

private fun whenUi(
    ui: AskForTableUi,
    name: String,
    online: Boolean,
) = DecisionUi(
    PantopusIcon.Utensils,
    CareTone.Sky,
    "Ask $name for a table",
    warning =
        when {
            !online -> DecisionFact(PantopusIcon.WifiOff, OFFLINE)
            else -> ui.problem?.let { DecisionFact(PantopusIcon.AlertCircle, it) }
        },
    primary = DecisionButton(if (ui.busy) "Checking…" else "Next", NEXT, busy = ui.busy || ui.waits, enabled = online),
    quiet = listOf(DecisionButton("Not now", CLOSE, enabled = !ui.busy)),
    ifNothing = "No one is asked yet.",
)

private fun stepUi(
    ui: AskForTableUi,
    step: TableStep,
    name: String,
    online: Boolean,
) = DecisionUi(
    PantopusIcon.Utensils,
    CareTone.Sky,
    step.page.title,
    step.page.line,
    facts =
        listOf(
            DecisionFact(PantopusIcon.Eye, step.page.seesLine),
            DecisionFact(PantopusIcon.Clock, step.page.answerLine, step.page.thenLine),
        ),
    warning =
        when {
            !online -> DecisionFact(PantopusIcon.WifiOff, OFFLINE)
            ui.maybe && !ui.busy -> DecisionFact(PantopusIcon.AlertCircle, ui.problem ?: MAYBE_ASKED)
            else -> null
        },
    primary = DecisionButton(if (ui.busy) "Asking…" else "Ask $name", ASK, busy = ui.busy, enabled = online),
    quiet = listOf(DecisionButton("Change the time or the number", CHANGE, enabled = !ui.busy && !ui.maybe)),
    // Once it may have arrived, "no one is asked" may not be true any more.
    ifNothing = step.page.nothingLine.takeIf { !ui.maybe && !ui.busy },
)

@Composable
private fun When(
    ui: AskForTableUi,
    viewModel: AskForTableViewModel,
) = Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
    if (ui.plans.isNotEmpty()) {
        Labeled("What is it for?") {
            val theirs = ui.plans.map { PlanChoice(it.id, listOfNotNull(it.title, it.whenWords()).joinToString(" · ")) }
            PlanChoiceGroup(
                choices = theirs + PlanChoice(OTHER, "Another day or time"),
                isSelected = { it.id == (ui.plan?.id ?: OTHER) },
                onSelect = { choice -> viewModel.forPlan(ui.plans.firstOrNull { it.id == choice.id }) },
            )
        }
    }
    if (ui.places.size > 1) {
        Labeled("Which one?") {
            PlanChoiceGroup(
                choices = ui.places.map { PlanChoice(it.id, it.name) },
                isSelected = { it.id == ui.place?.id },
                onSelect = { viewModel.atPlace(it.id) },
            )
        }
    }
    if (ui.plan == null) DayAndTime(ui, viewModel::at)
    People(ui.people, viewModel::people)
}

private fun PlanDto.whenWords(): String? {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    return instantOf(startsAt)?.atZone(zone)?.format(WHEN)
}

@Composable
private fun Labeled(
    label: String,
    content: @Composable () -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    content()
}

@Composable
private fun DayAndTime(
    ui: AskForTableUi,
    onAt: (LocalDateTime) -> Unit,
) {
    var picks by remember { mutableStateOf(false) }
    val zone = AskForTableViewModel.zoneOf(ui.place)
    Labeled("Day and time") {
        CareButton(
            ui.at?.format(WHEN) ?: "Choose a day and a time",
            { picks = true },
            Modifier.fillMaxWidth().testTag("askTable.when"),
            kind = CareButtonKind.Outlined,
            enabled = !ui.busy,
        )
        // On the chosen day: two places can change their clocks at different times.
        val then = ui.at ?: LocalDateTime.now()
        val here = then.atZone(zone).offset == then.atZone(ZoneId.systemDefault()).offset
        if (!here) Text("The time at ${ui.place?.name.orEmpty()}.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
    }
    if (picks) {
        FutureDateTimePickerDialogs(
            initial = ui.at,
            onPicked = {
                picks = false
                onAt(it)
            },
            onDismiss = { picks = false },
        )
    }
}

@Composable
private fun People(
    count: Int,
    onCount: (Int) -> Unit,
) = Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(6.dp),
) {
    Text(
        "How many people, with you?",
        fontSize = 15.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.weight(1f),
    )
    CareButton(
        "−",
        { onCount(count - 1) },
        Modifier.testTag("askTable.fewer"),
        kind = CareButtonKind.Quiet,
        saidAs = "One fewer",
        enabled = count > AskForTableUi.FEWEST,
    )
    Text(
        "$count",
        fontSize = 18.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        textAlign = TextAlign.Center,
        modifier = Modifier.widthIn(min = 30.dp).semantics { liveRegion = LiveRegionMode.Polite },
    )
    CareButton(
        "+",
        { onCount(count + 1) },
        Modifier.testTag("askTable.more"),
        kind = CareButtonKind.Quiet,
        saidAs = "One more",
        enabled = count < AskForTableUi.MOST,
    )
}
