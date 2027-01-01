@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.verification

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.phone_verify.PhoneVerifySheet
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListCallbacks
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListScreen

/** P8 / T6.2c — Settings → Verification (status grid). */
@Composable
fun VerificationCenterScreen(
    onBack: () -> Unit = {},
    onOpenVerificationHomes: () -> Unit,
    viewModel: VerificationCenterViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var verifiesPhone by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.load() }
    GroupedListScreen(
        title = viewModel.title,
        state = state,
        footerCaption = viewModel.footerCaption,
        callbacks =
            GroupedListCallbacks(
                onBack = onBack,
                onTapRow = {
                    when (it) {
                        "photoid.status" -> onOpenVerificationHomes()
                        VerificationCenterViewModel.PHONE_VERIFY_ROW -> verifiesPhone = true
                        else -> viewModel.onRow(it)
                    }
                },
                onRetry = viewModel::load,
            ),
    )
    if (verifiesPhone) {
        PhoneVerifySheet(
            why = "We send you a code to make sure the number is yours. It takes about 30 seconds.",
            onDismiss = { verifiesPhone = false },
            onVerified = {
                verifiesPhone = false
                viewModel.phoneVerified()
            },
        )
    }
}
