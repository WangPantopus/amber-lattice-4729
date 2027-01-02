package app.pantopus.android.ui.screens.gigs.alerts

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.discoverbusinesses.ShopAreaSheet
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * "Task alerts", from the links over the tasks ([TaskAlertsViewModel]): the kinds of work, the center and distance, whether the
 * phone says so, and the alerts there are already. [onClose] with what to say on the tasks once one was saved. Mirrors iOS
 * `TaskAlertsView`.
 */
@Composable
internal fun TaskAlertsScreen(
    onClose: (TaskAlertSaid?) -> Unit,
    viewModel: TaskAlertsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var choosingArea by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ui.done) { ui.done?.let(onClose) }
    // What is being saved is not left halfway.
    BackHandler(enabled = ui.busy) {}
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("taskAlerts")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Task alerts", onBack = { if (!ui.busy) onClose(null) })
            when (ui.phase) {
                TaskAlertsPhase.Loading ->
                    Shimmer(
                        width = 320.dp,
                        height = 320.dp,
                        cornerRadius = Radii.lg,
                        modifier =
                            Modifier.fillMaxWidth().padding(Spacing.s4).semantics { contentDescription = "Loading your alerts" },
                    )
                TaskAlertsPhase.Failed ->
                    EmptyState(
                        PantopusIcon.CloudOff,
                        "Couldn’t load this",
                        "We couldn’t load your alerts.",
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                    )
                TaskAlertsPhase.Loaded -> AlertsPage(ui, viewModel) { choosingArea = true }
            }
        }
        AlertsToast(ui.toast, viewModel::dismissToast, Modifier.align(Alignment.TopCenter))
    }
    if (choosingArea) ShopAreaSheet(onChanged = viewModel::findCenter, onClose = { choosingArea = false })
    ui.question?.let { question -> AlertsQuestion(question, { viewModel.changeAndSave(question) }, viewModel::closeQuestion) }
}

@Composable
private fun AlertsPage(
    ui: TaskAlertsUi,
    viewModel: TaskAlertsViewModel,
    onChooseArea: () -> Unit,
) = Column(modifier = Modifier.fillMaxSize()) {
    val scroll = rememberScrollState()
    Box(modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            AlertKindsCard(ui, viewModel::toggleAny, viewModel::toggle)
            AlertAreaCard(ui, onChooseArea, viewModel::choose)
            AlertTellingCard(ui, viewModel::setTells)
            OtherAlerts(ui, viewModel, scroll)
            AlertLine("Saving an alert never makes an offer for you. You can save one with notifications off.")
        }
    }
    AlertsBar(ui, viewModel::save)
}

@Composable
private fun ColumnScope.OtherAlerts(
    ui: TaskAlertsUi,
    viewModel: TaskAlertsViewModel,
    page: ScrollState,
) {
    if (ui.others.isEmpty()) return
    val scope = rememberCoroutineScope()
    AlertHeading(if (ui.isNew) "Your alerts" else "Your other alerts")
    ui.others.forEach { alert ->
        TaskAlertRow(
            alert = alert,
            enabled = !ui.busy,
            onEdit = {
                viewModel.edit(alert)
                scope.launch { page.animateScrollTo(0) }
            },
            onNotify = { on -> viewModel.setNotify(alert, on) },
        )
    }
}

@Composable
private fun AlertsBar(
    ui: TaskAlertsUi,
    onSave: () -> Unit,
) = Column(
    modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).navigationBarsPadding(),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    Column(
        modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        ui.problem?.let { DealProblem(it, Modifier.testTag("taskAlerts.problem")) }
        CareButton(
            "Save alert",
            onSave,
            Modifier.fillMaxWidth().testTag("taskAlerts.save"),
            kind = CareButtonKind.Filled,
            enabled = ui.canSave,
            busy = ui.saving,
        )
    }
}

@Composable
private fun AlertsToast(
    said: TaskAlertSaid?,
    onRead: () -> Unit,
    modifier: Modifier,
) {
    LaunchedEffect(said) {
        if (said != null) {
            delay(toastDurationMillis(said.text))
            onRead()
        }
    }
    said?.let {
        Toast(ToastMessage(it.text, if (it.isError) ToastKind.Error else ToastKind.Success), modifier.padding(top = 72.dp))
    }
}

/** What is saved already and would change: nothing happens before it was read. */
@Composable
private fun AlertsQuestion(
    question: AlertQuestion,
    onChange: () -> Unit,
    onClose: () -> Unit,
) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(question.title) },
    text = {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            question.lines.forEach { Text(it) }
        }
    },
    confirmButton = {
        TextButton(onClick = onChange, modifier = Modifier.testTag("taskAlerts.change")) { Text("Change and save") }
    },
    dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
)

private val PAGE_WIDTH = 640.dp
