package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Move a day's visits", from a business's Bookings ([MoveDayViewModel]): the day with its visits and their answers, then a new
 * time for each picked one. Mirrors iOS `MoveDayView`.
 */
@Composable
internal fun MoveDayScreen(
    onBack: () -> Unit,
    onNavigate: (String) -> Unit,
    viewModel: MoveDayViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val onTimes = ui.times != null
    // Somebody may have answered while the page was away.
    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose { }
    }
    // While customers are asked the page stays; from the new times Back is the day.
    BackHandler(enabled = onTimes || ui.busy) { viewModel.startOver() }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("moveDay")) {
        ContentDetailTopBar(
            title = if (onTimes) "New times" else "Move a day’s visits",
            onBack = { if (onTimes || ui.busy) viewModel.startOver() else onBack() },
        )
        when (ui.phase) {
            MoveDayPhase.Unavailable ->
                EmptyState(
                    PantopusIcon.CalendarClock,
                    "Not available yet",
                    "This isn’t available yet. You can move each visit from its own page.",
                )
            MoveDayPhase.NotMine ->
                EmptyState(
                    PantopusIcon.Lock,
                    "Move a day’s visits",
                    "Only somebody who runs this business’s bookings can move its visits.",
                )
            else ->
                // Each step starts at its top.
                key(onTimes) {
                    if (onTimes) {
                        NewTimesStep(ui, viewModel)
                    } else {
                        DayStep(ui, viewModel) { id ->
                            onNavigate(SchedulingRoutes.bookingDetail(id, SchedulingRoutes.OWNER_KIND_BUSINESS, viewModel.businessId))
                        }
                    }
                }
        }
    }
    ui.picking?.let { MoveDayTimeSheet(it, onPick = viewModel::take, onRetry = viewModel::pick, onClose = viewModel::closePicker) }
}

// ─── The day ──────────────────────────────────────────────────────────────────

@Composable
private fun DayStep(
    ui: MoveDayUi,
    viewModel: MoveDayViewModel,
    onOpen: (String) -> Unit,
) {
    val loaded = ui.phase == MoveDayPhase.Loaded
    val canMove = loaded && ui.visits.any { it.canAsk }
    MoveDayPage(bar = { if (canMove) FindBar(ui, viewModel::find) }) {
        MoveDayField(ui.day, enabled = !ui.busy, onDay = viewModel::show)
        when {
            ui.phase == MoveDayPhase.Failed ->
                EmptyState(
                    PantopusIcon.CloudOff,
                    "Couldn’t load this",
                    "We couldn’t load this day’s visits.",
                    ctaTitle = "Try again",
                    onCta = viewModel::load,
                )
            !loaded -> Shimmer(width = 320.dp, height = 260.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            ui.visits.isEmpty() -> DealNote("No visits on ${VisitTime.day(ui.day)}.")
            else -> {
                if (ui.waiting.isNotEmpty()) WaitingCard(ui.waiting)
                if (canMove) DealNote("Nothing moves yet. Next you see a new time for each visit.")
                DayList(ui, viewModel, onOpen)
            }
        }
    }
}

@Composable
private fun DayList(
    ui: MoveDayUi,
    viewModel: MoveDayViewModel,
    onOpen: (String) -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
    MoveDayHeading(if (ui.visits.any { it.asked != null }) VisitTime.day(ui.day) else "Which visits can’t happen?") {
        if (ui.open.size > 1) {
            CareTextAction("Choose all", viewModel::chooseAll, Modifier.testTag("moveDay.all"), enabled = !ui.busy)
        }
    }
    CareCard {
        ui.visits.forEachIndexed { index, visit ->
            if (index > 0) CareRowDivider(startsAtWords = false)
            DayVisitRow(
                visit = visit,
                picked = visit.id in ui.picked,
                why = ui.refused[visit.id],
                enabled = !ui.busy,
                does =
                    DayVisitActions(
                        toggle = { viewModel.toggle(visit) },
                        sendAgain = { viewModel.sendAgain(visit) },
                        open = { onOpen(visit.id) },
                    ),
            )
        }
    }
}

@Composable
private fun FindBar(
    ui: MoveDayUi,
    onFind: () -> Unit,
) {
    val label =
        when {
            ui.finding -> "Looking for times…"
            ui.chosen.isEmpty() -> "Find new times"
            else -> "Find new times for ${ui.chosen.size}"
        }
    MoveDayBar(
        DealAction(label, onFind, enabled = ui.canFind, tag = "moveDay.find"),
        note = "Choose up to ${MoveDayUi.MOST} at once.".takeIf { ui.chosen.size > MoveDayUi.MOST },
        problem = ui.problem,
    )
}

// ─── New times ────────────────────────────────────────────────────────────────

@Composable
private fun NewTimesStep(
    ui: MoveDayUi,
    viewModel: MoveDayViewModel,
) = MoveDayPage(bar = { AskBar(ui, viewModel) }) {
    CareCard {
        ui.chosen.forEachIndexed { index, visit ->
            if (index > 0) CareRowDivider(startsAtWords = false)
            NewTimeRow(
                visit = visit,
                time = ui.times?.get(visit.id),
                clash = ui.clashWith(visit),
                asking = ui.asking?.id == visit.id,
                enabled = !ui.busy,
                does = NewTimeActions(change = { viewModel.pick(visit) }, leaveOut = { viewModel.toggle(visit) }),
            )
        }
    }
    CareCard(Modifier.testTag("moveDay.next")) {
        Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                "What happens next",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            NEXT_LINES.forEach { MoveDayPoint(it) }
        }
    }
}

@Composable
private fun AskBar(
    ui: MoveDayUi,
    viewModel: MoveDayViewModel,
) {
    val left = ui.chosen.size - ui.ready.size
    MoveDayBar(
        DealAction(askLabel(ui), viewModel::askAll, enabled = ui.canAsk, tag = "moveDay.ask"),
        back = DealAction("Back", viewModel::startOver, enabled = !ui.busy, tag = "moveDay.back"),
        note =
            when (left) {
                0 -> null
                1 -> "1 visit without a new time stays as it is."
                else -> "$left visits without a new time stay as they are."
            },
    )
}

private fun askLabel(ui: MoveDayUi): String {
    val asking = ui.asking
    val ready: List<DayVisitDto> = ui.ready
    return when {
        asking != null -> "Asking ${asking.number} of ${asking.count}…"
        ready.isEmpty() -> "Ask nobody"
        ready.size == 1 -> "Ask ${ready.first().customer}"
        else -> "Ask all ${ready.size}"
    }
}

private val NEXT_LINES =
    listOf(
        "Each customer is asked about their own visit only. They can take the new time or keep the old one.",
        "A visit stays where it is until its customer says yes. Nothing is canceled if nobody answers.",
        "Prices and what’s already paid stay the same. Your usual cancellation terms hold.",
        "A new time isn’t held. If it’s taken before they say yes, the old time stays and you’re told.",
    )

// ─── The frame ────────────────────────────────────────────────────────────────

/** The page scrolls, its bar stays. */
@Composable
private fun MoveDayPage(
    bar: @Composable () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier = Modifier.fillMaxSize()) {
    Box(
        modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            content = content,
        )
    }
    Box(modifier = Modifier.background(PantopusColors.appSurface).navigationBarsPadding()) { bar() }
}

/** What there is to know before the button, and the button. */
@Composable
private fun MoveDayBar(
    action: DealAction,
    note: String?,
    back: DealAction? = null,
    problem: String? = null,
) = Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    Column(
        modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        problem?.let { DealProblem(it, Modifier.testTag("moveDay.problem")) }
        note?.let { DealNote(it) }
        DealButtons(action, quiet = back)
    }
}

private val PAGE_WIDTH = 640.dp
