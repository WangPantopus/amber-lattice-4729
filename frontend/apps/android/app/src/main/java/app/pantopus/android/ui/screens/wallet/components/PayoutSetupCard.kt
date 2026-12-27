@file:Suppress("PackageNaming", "LongMethod", "MagicNumber")

package app.pantopus.android.ui.screens.wallet.components

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.connect.PayoutSetupDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.connect.ConnectRepository
import app.pantopus.android.ui.screens.contentdetail.SheetPrimaryButton
import app.pantopus.android.ui.screens.wallet.openStripeHostedUrl
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Stripe's page for the bank account, and how things stand once somebody is back from it. */
@HiltViewModel
class PayoutSetupViewModel
    @Inject
    constructor(
        private val connect: ConnectRepository,
    ) : ViewModel() {
        data class Ui(
            val opening: Boolean = false,
            /** Stripe's page, to be opened once. */
            val url: String? = null,
            val error: String? = null,
            /** What Stripe said on the way back, until the page around is read again. */
            val fresh: PayoutSetupDto? = null,
        )

        private val _ui = MutableStateFlow(Ui())
        val ui: StateFlow<Ui> = _ui.asStateFlow()
        private var isAway = false

        fun open(gigId: String?) {
            if (_ui.value.opening) return
            _ui.value = Ui(opening = true, fresh = _ui.value.fresh)
            viewModelScope.launch {
                when (val link = connect.openPayoutSetup(gigId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(url = link.data.url) }
                    is NetworkResult.Failure -> _ui.update { it.copy(opening = false, error = link.error.message) }
                }
            }
        }

        fun left() {
            isAway = true
            _ui.update { it.copy(url = null) }
        }

        fun couldNotOpen() = _ui.update { it.copy(opening = false, url = null, error = "Couldn't open your browser. Try again.") }

        fun back(
            gigId: String?,
            onReturn: (isReady: Boolean) -> Unit,
        ) {
            if (!isAway) return
            isAway = false
            viewModelScope.launch {
                when (val now = connect.payoutSetup(gigId)) {
                    is NetworkResult.Success -> {
                        _ui.value = Ui(fresh = now.data.payoutSetup)
                        onReturn(now.data.ready)
                    }
                    is NetworkResult.Failure -> _ui.update { it.copy(opening = false, error = now.error.message) }
                }
            }
        }

        fun readAgain() = _ui.update { it.copy(fresh = null) }
    }

/**
 * "Add your bank account": for whoever was picked for a paid task, on its page ([gigId]), and for whoever has money waiting in
 * the wallet. The sentences and the button come from the server (`backend/services/payoutSetup.js`), the same as on the website.
 */
@Composable
fun PayoutSetupCard(
    setup: PayoutSetupDto,
    modifier: Modifier = Modifier,
    gigId: String? = null,
    viewModel: PayoutSetupViewModel = hiltViewModel(),
    onReturn: (isReady: Boolean) -> Unit,
) {
    val context = LocalContext.current
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val shown = ui.fresh ?: setup
    LaunchedEffect(setup) { viewModel.readAgain() }
    LaunchedEffect(ui.url) {
        ui.url?.let { url ->
            runCatching { openStripeHostedUrl(context, url) }.onSuccess { viewModel.left() }.onFailure { viewModel.couldNotOpen() }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.back(gigId, onReturn) }

    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.primary300, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("payoutSetup"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Box(
                modifier = Modifier.size(36.dp).clip(CircleShape).background(PantopusColors.primary50),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Landmark, contentDescription = null, size = 18.dp, tint = PantopusColors.primary700)
            }
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    text = shown.title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.testTag("payoutSetup.title"),
                )
                Text(
                    text = shown.line,
                    fontSize = 14.sp,
                    color = PantopusColors.appTextStrong,
                    modifier = Modifier.testTag("payoutSetup.line"),
                )
            }
        }
        ui.error?.let {
            Text(text = it, fontSize = 13.sp, color = PantopusColors.error, modifier = Modifier.testTag("payoutSetup.error"))
        }
        shown.button?.let { button ->
            SheetPrimaryButton(
                label = if (ui.opening) "Opening Stripe…" else button,
                enabled = !ui.opening,
                modifier = Modifier.fillMaxWidth().testTag("payoutSetup.open"),
                onClick = {
                    if (shown.action == "support") {
                        runCatching {
                            context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:support@pantopus.com?subject=Payouts")))
                        }.onFailure { viewModel.couldNotOpen() }
                    } else {
                        viewModel.open(gigId)
                    }
                },
            )
        }
    }
}
