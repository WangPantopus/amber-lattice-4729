package app.pantopus.android.ui.screens.dispatch.help

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.screens.dispatch.AccessChip
import app.pantopus.android.ui.screens.phone_verify.PhoneVerifySheet
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListCallbacks
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListScreen
import app.pantopus.android.ui.theme.Spacing

/**
 * "Ways I Can Help" (Track A 2B): one Settings screen on the shared grouped-list shell. [onOpenPayouts] opens Payments &
 * payouts, [onVerifyHome] the verification centre; the phone check opens over it as the app's own sheet.
 */
@Composable
fun WaysICanHelpScreen(
    onBack: () -> Unit,
    onOpenPayouts: () -> Unit,
    onVerifyHome: () -> Unit,
    viewModel: WaysICanHelpViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val banner by viewModel.banner.collectAsStateWithLifecycle()
    val rate by viewModel.rate.collectAsStateWithLifecycle()
    val gone by viewModel.gone.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var phoneOpen by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(gone) { if (gone) onBack() }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.error(it) } }
    LaunchedEffect(Unit) {
        viewModel.doors.collect { door ->
            when (door) {
                HelpDoor.Phone -> phoneOpen = true
                HelpDoor.Payouts -> onOpenPayouts()
                HelpDoor.VerifyHome -> onVerifyHome()
            }
        }
    }
    Box(modifier = Modifier.fillMaxSize().testTag("waysICanHelp")) {
        GroupedListScreen(
            title = "Ways I can help",
            state = state,
            banner = banner,
            callbacks =
                GroupedListCallbacks(
                    onBack = onBack,
                    onTapRow = viewModel::onRow,
                    onToggleRow = viewModel::onToggle,
                    onSetSlider = viewModel::onSlider,
                    onSelectChip = viewModel::onChip,
                    onTapBanner = viewModel::resume,
                    onRetry = viewModel::load,
                ),
        )
        ToastHost(controller = toast)
    }
    if (phoneOpen) {
        PhoneVerifySheet(
            why = "Paid help needs a verified phone.",
            onDismiss = { phoneOpen = false },
            onVerified = {
                phoneOpen = false
                viewModel.load()
            },
        )
    }
    rate?.let { edit -> RateDialog(edit, viewModel) }
}

/** The least the person would take for one paid category: by the hour or for the job. Private to them. */
@Composable
private fun RateDialog(
    edit: RateEdit,
    viewModel: WaysICanHelpViewModel,
) {
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll().testTag("waysICanHelp.rate"),
        onDismissRequest = viewModel::closeRate,
        title = { Text("Least for ${edit.label}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text("Only you see this. You're asked only when an offer is at least this.")
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    RateKindChip("By the hour", edit.kind == WaysICanHelpViewModel.KIND_HOURLY) {
                        viewModel.setRateKind(WaysICanHelpViewModel.KIND_HOURLY)
                    }
                    RateKindChip("For the job", edit.kind == WaysICanHelpViewModel.KIND_FLAT) {
                        viewModel.setRateKind(WaysICanHelpViewModel.KIND_FLAT)
                    }
                }
                PantopusTextField(
                    label = "Dollars",
                    value = edit.dollars,
                    onValueChange = viewModel::setRateDollars,
                    placeholder = "25.00",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    fieldTestTag = "waysICanHelp.rate.amount",
                )
            }
        },
        confirmButton = { TextButton(onClick = viewModel::saveRate) { Text("Save") } },
        dismissButton = { TextButton(onClick = viewModel::closeRate) { Text("Cancel") } },
    )
}

@Composable
private fun RateKindChip(
    label: String,
    chosen: Boolean,
    onClick: () -> Unit,
) = AccessChip(label = label, chosen = chosen, tag = "waysICanHelp.rate.$label", onClick = onClick)
