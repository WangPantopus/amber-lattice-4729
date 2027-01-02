package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.localrequests.LocalRequestSettingsDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Local requests", from Hours & booking and from the business's Quotes: whether new public tasks that fit are shown to it,
 * which work, how far, how many a day and the smallest job. While it rests, only until when. Mirrors iOS
 * `LocalRequestSettingsView`.
 */
@Composable
fun LocalRequestSettingsScreen(
    onBack: () -> Unit,
    onOpen: (LocalRequestDoor) -> Unit,
    viewModel: LocalRequestSettingsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var asksToDiscard by rememberSaveable { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(ui.said) {
        ui.said?.let {
            toast.success(it)
            viewModel.wasSaid()
        }
    }
    BackHandler(enabled = ui.dirty) { asksToDiscard = true }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("localRequests")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Local requests", onBack = { if (ui.dirty) asksToDiscard = true else onBack() })
            SettingsContent(ui, viewModel, onOpen)
        }
        ToastHost(controller = toast)
    }
    ui.needsLicense?.let { kind ->
        LocalRequestLicenseSheet(kind.label, viewModel::closeLicense) {
            viewModel.closeLicense()
            onOpen(LocalRequestDoor.Record)
        }
    }
    if (asksToDiscard) {
        AlertDialog(
            onDismissRequest = { asksToDiscard = false },
            title = { Text("Discard changes?") },
            text = { Text("What you changed here isn’t saved.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        asksToDiscard = false
                        onBack()
                    },
                ) { Text("Discard", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asksToDiscard = false }) { Text("Keep editing") } },
        )
    }
}

@Composable
private fun SettingsContent(
    ui: LocalRequestSettingsUi,
    viewModel: LocalRequestSettingsViewModel,
    onOpen: (LocalRequestDoor) -> Unit,
) {
    val saved = ui.saved
    val draft = ui.draft
    when {
        ui.phase == LocalRequestPhase.Loading ->
            LocalRequestPage(bar = {}) {
                listOf(260.dp, 180.dp).forEach {
                    Shimmer(width = 320.dp, height = it, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                }
            }
        ui.phase == LocalRequestPhase.Unavailable ->
            EmptyState(PantopusIcon.Info, "Not available yet", "This isn’t available yet.")
        ui.phase == LocalRequestPhase.Forbidden ->
            EmptyState(PantopusIcon.Lock, "Local requests", "You don’t have permission to send quotes for this business.")
        saved == null || draft == null ->
            EmptyState(PantopusIcon.AlertCircle, "Couldn’t load this", ui.failure, ctaTitle = "Try again", onCta = viewModel::load)
        saved.on && saved.paused -> Resting(ui, saved, viewModel)
        else -> Settings(ui, saved, draft, viewModel, onOpen)
    }
}

@Composable
private fun Settings(
    ui: LocalRequestSettingsUi,
    saved: LocalRequestSettingsDto,
    draft: LocalRequestDraft,
    viewModel: LocalRequestSettingsViewModel,
    onOpen: (LocalRequestDoor) -> Unit,
) {
    var showsExample by rememberSaveable { mutableStateOf(false) }
    var pausing by rememberSaveable { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    LocalRequestPage(
        bar = {
            DealFooter(
                primary =
                    DealAction(
                        "Save",
                        onClick = {
                            focus.clearFocus()
                            viewModel.save()
                        },
                        enabled = ui.canSave,
                        busy = ui.saving,
                        tag = "localRequests.save",
                    ),
                second = DealAction("See an example", { showsExample = true }, tag = "localRequests.example"),
                quiet =
                    DealAction("Pause", { pausing = true }, enabled = !ui.dirty && !ui.saving, tag = "localRequests.pause")
                        .takeIf { saved.on },
            )
        },
    ) {
        LocalRequestNeed.firstOf(saved.needs)?.let { Need(it, onOpen) }
        OnOff(draft, viewModel)
        Work(ui, saved, draft, viewModel)
        Limits(saved, draft, viewModel)
        ui.problem?.let { DealProblem(it, Modifier.testTag("localRequests.problem")) }
    }
    if (showsExample) LocalRequestExampleSheet { showsExample = false }
    if (pausing) {
        LocalRequestPauseSheet(onClose = { pausing = false }) {
            pausing = false
            viewModel.pause(it)
        }
    }
}

@Composable
private fun Need(
    need: LocalRequestNeed,
    onOpen: (LocalRequestDoor) -> Unit,
) = LocalRequestCard("localRequests.needs") {
    DealNote(need.words)
    if (need.link != null && need.door != null) {
        CareButton(
            need.link,
            { onOpen(need.door) },
            Modifier.fillMaxWidth().testTag("localRequests.needs.open"),
            kind = CareButtonKind.Outlined,
        )
    }
}

@Composable
private fun OnOff(
    draft: LocalRequestDraft,
    viewModel: LocalRequestSettingsViewModel,
) = LocalRequestCard("localRequests.switchPanel") {
    Row(
        modifier =
            Modifier
                .toggleable(draft.on, role = Role.Switch) { on -> viewModel.change { it.copy(on = on) } }
                .testTag("localRequests.switch"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LocalRequestHeading(
            "Show me matching local tasks",
            "Up to ${draft.perDay} in 24 hours. They wait for you in Quotes.",
            Modifier.weight(1f).padding(end = Spacing.s3),
        )
        Switch(
            checked = draft.on,
            onCheckedChange = null,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.primary600),
        )
    }
}

@Composable
private fun ColumnScope.WorkKinds(
    ui: LocalRequestSettingsUi,
    draft: LocalRequestDraft,
    viewModel: LocalRequestSettingsViewModel,
) {
    LocalRequestChips {
        ui.kinds.forEach { kind ->
            LocalRequestChip(
                label = kind.label,
                chosen = kind.key in draft.kinds,
                tag = "localRequests.kind.${kind.key}",
                several = true,
                needsLicense = !kind.available,
            ) { viewModel.toggle(kind) }
        }
    }
    ui.lapsed?.let { DealProblem(it, Modifier.testTag("localRequests.lapsed")) }
}

@Composable
private fun Work(
    ui: LocalRequestSettingsUi,
    saved: LocalRequestSettingsDto,
    draft: LocalRequestDraft,
    viewModel: LocalRequestSettingsViewModel,
) = LocalRequestCard("localRequests.work") {
    LocalRequestHeading("Work you want", "Up to ${saved.options.maxKinds} kinds.")
    WorkKinds(ui, draft, viewModel)
    LocalRequestHeading("How far")
    LocalRequestChips {
        saved.options.radiusMiles.forEach { miles ->
            LocalRequestChip("$miles mi", draft.miles == miles, "localRequests.miles.$miles") {
                viewModel.change { it.copy(miles = miles) }
            }
        }
    }
}

@Composable
private fun Limits(
    saved: LocalRequestSettingsDto,
    draft: LocalRequestDraft,
    viewModel: LocalRequestSettingsViewModel,
) = LocalRequestCard("localRequests.limits") {
    LocalRequestHeading("How many in 24 hours")
    LocalRequestChips {
        saved.options.perDay.forEach { count ->
            LocalRequestChip("$count", draft.perDay == count, "localRequests.perDay.$count") {
                viewModel.change { it.copy(perDay = count) }
            }
        }
    }
    LocalRequestHeading("Smallest job", "Only for tasks with a set price. Nobody else sees this.")
    PantopusTextField(
        label = "Amount in dollars",
        value = draft.smallest,
        onValueChange = { typed -> viewModel.change { it.copy(smallest = typed) } },
        placeholder = "Any",
        fieldTestTag = "localRequests.smallest",
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
    )
}

@Composable
private fun Resting(
    ui: LocalRequestSettingsUi,
    saved: LocalRequestSettingsDto,
    viewModel: LocalRequestSettingsViewModel,
) = LocalRequestPage(
    bar = {
        DealFooter(DealAction("Start again now", { viewModel.pause(null) }, busy = ui.saving, tag = "localRequests.resume"))
    },
) {
    LocalRequestCard("localRequests.paused") {
        LocalRequestHeading(saved.pausedUntilText?.let { "Paused until $it" } ?: "Local requests are paused", LOCAL_REQUESTS_REST)
    }
    LocalRequestCard("localRequests.until") {
        LocalRequestHeading("Until when?")
        LocalRequestPauseChips(openEnded = saved.pausedUntil == null, onPick = viewModel::pause)
    }
    ui.problem?.let { DealProblem(it, Modifier.testTag("localRequests.problem")) }
}
