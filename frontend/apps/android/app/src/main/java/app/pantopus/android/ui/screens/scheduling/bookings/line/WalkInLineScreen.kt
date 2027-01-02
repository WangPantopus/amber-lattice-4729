package app.pantopus.android.ui.screens.scheduling.bookings.line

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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.WalkInLineDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** What the page's rows and buttons do, besides changing the line. */
private class LineOpens(
    val booking: (id: String) -> Unit,
    val person: (id: String) -> Unit,
    val add: () -> Unit,
    /** "Close the line?", asked where it was pressed. */
    val close: (LinePart) -> Unit,
)

/**
 * "Walk-in line", from a business's Bookings ([WalkInLineViewModel]): the wait and who is being served, who waits in which order,
 * the day's settings, and the buttons that call the next person always at hand under the page. Mirrors iOS `WalkInLineView`.
 */
@Composable
internal fun WalkInLineScreen(
    onBack: () -> Unit,
    onNavigate: (String) -> Unit,
    viewModel: WalkInLineViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var adding by rememberSaveable { mutableStateOf(false) }
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    var closing by rememberSaveable { mutableStateOf<LinePart?>(null) }
    CrewDayRefreshing(refresh = { viewModel.read() })
    val opens =
        LineOpens(
            booking = { id ->
                onNavigate(SchedulingRoutes.bookingDetail(id, SchedulingRoutes.OWNER_KIND_BUSINESS, viewModel.businessId))
            },
            person = { id ->
                viewModel.forgetProblem()
                openId = id
            },
            add = {
                viewModel.forgetProblem()
                adding = true
            },
            close = { part -> closing = part },
        )
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("walkInLine")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Walk-in line", onBack = onBack)
            val line = ui.line
            if (line == null) NoLine(ui, viewModel::retry) else LinePage(ui, line, viewModel, opens)
        }
        LineToast(ui.toast, viewModel::dismissToast, Modifier.align(Alignment.TopCenter))
    }
    if (adding) LineAddSheet(ui, viewModel) { adding = false }
    openId?.let { id -> LinePersonSheet(id, ui, viewModel) { openId = null } }
    closing?.let { part ->
        LineQuestion(
            title = "Close the line?",
            words = ui.closingWords,
            yes = "Close for today",
            no = "Keep it open",
            onYes = { viewModel.setOpen(false, part) },
            onClose = { closing = null },
        )
    }
}

@Composable
private fun LineToast(
    text: String?,
    onRead: () -> Unit,
    modifier: Modifier,
) {
    LaunchedEffect(text) {
        if (text != null) {
            delay(toastDurationMillis(text))
            onRead()
        }
    }
    text?.let { Toast(ToastMessage(it, ToastKind.Success), modifier.padding(top = 72.dp)) }
}

@Composable
private fun NoLine(
    ui: WalkInLineUi,
    onRetry: () -> Unit,
) = when (ui.phase) {
    LinePhase.Unavailable -> EmptyState(PantopusIcon.Users, "Not available yet", "The walk-in line isn’t available yet.")
    LinePhase.NotMine ->
        EmptyState(
            PantopusIcon.Lock,
            "Your role can’t open the line",
            "It shows who is waiting. Ask whoever manages this business’s bookings.",
        )
    LinePhase.Failed ->
        EmptyState(PantopusIcon.CloudOff, "Couldn’t load this", ui.failure.orEmpty(), ctaTitle = "Try again", onCta = onRetry)
    else -> Shimmer(width = 320.dp, height = 180.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth().padding(Spacing.s4))
}

@Composable
private fun LinePage(
    ui: WalkInLineUi,
    line: WalkInLineDto,
    viewModel: WalkInLineViewModel,
    opens: LineOpens,
) = Column(modifier = Modifier.fillMaxSize()) {
    Box(
        modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            LineContent(ui, line, viewModel, opens)
        }
    }
    LineBar(ui, line, viewModel, opens)
}

@Composable
private fun ColumnScope.LineContent(
    ui: WalkInLineUi,
    line: WalkInLineDto,
    viewModel: WalkInLineViewModel,
    opens: LineOpens,
) {
    if (line.places.size > 1) {
        LineChoice(
            label = "Place",
            options = line.places.map { it.id to it.name },
            chosen = line.place.id,
            tag = "walkInLine.place",
            enabled = !ui.busy,
            onPick = viewModel::show,
        )
    }
    LineNowCard(line, opens.booking)
    CareCard(Modifier.testTag("walkInLine.people")) {
        if (line.people.isEmpty()) LineNote("Nobody is waiting. Add the next person who comes in.", Modifier.padding(Spacing.s4))
        line.people.forEachIndexed { index, person ->
            if (index > 0) CareRowDivider(startsAtWords = false)
            LinePersonRow(person, enabled = !ui.busy) { opens.person(person.id) }
        }
    }
    LineWaitCard(ui, viewModel::setWait)
    LineOpenCard(line.open, enabled = !ui.busy) { open ->
        if (open) viewModel.setOpen(true) else opens.close(LinePart.Settings)
    }
    if (line.open) LineAddRow(hasServices = line.services.isNotEmpty(), enabled = !ui.busy, onClick = opens.add)
    ui.problemAt(LinePart.Settings)?.let { DealProblem(it, Modifier.testTag("walkInLine.problem")) }
}

/** However long the line is, one tap calls. With nobody waiting there is no bar; the switch closes the line. */
@Composable
private fun LineBar(
    ui: WalkInLineUi,
    line: WalkInLineDto,
    viewModel: WalkInLineViewModel,
    opens: LineOpens,
) {
    val problem = ui.problemAt(LinePart.Calling)
    val first = line.people.firstOrNull()
    if (first == null && problem == null) return
    Column(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Column(
            modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            problem?.let { DealProblem(it, Modifier.testTag("walkInLine.problem")) }
            if (first == null) return@Column
            CareButton(
                "Call ${first.name} next",
                { viewModel.call(first) },
                Modifier.fillMaxWidth().testTag("walkInLine.call"),
                kind = CareButtonKind.Filled,
                enabled = !ui.busy,
            )
            val beside = mutableListOf<@Composable (Modifier) -> Unit>()
            if (line.people.size > 1) {
                beside += { LineSecond("Skip ${first.name}", "walkInLine.skip", !ui.busy, it) { viewModel.skipPerson(first) } }
            }
            if (line.open) {
                beside += { LineSecond("Close the line", "walkInLine.close", !ui.busy, it) { opens.close(LinePart.Calling) } }
            }
            if (beside.isNotEmpty()) CareButtons(beside)
        }
    }
}

@Composable
internal fun LineSecond(
    label: String,
    tag: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) = CareButton(label, onClick, modifier.testTag(tag), kind = CareButtonKind.Outlined, enabled = enabled)

private val PAGE_WIDTH = 640.dp
