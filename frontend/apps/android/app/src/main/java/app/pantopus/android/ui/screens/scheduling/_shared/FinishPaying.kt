@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class FinishPayingUi(val busy: Boolean = false, val error: String? = null)

/** Paying for a booking that was left unpaid, on its own page. Only the server's answer says it's paid. */
@HiltViewModel
class FinishPayingViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        flags: SchedulingFeatureFlags,
    ) : ViewModel() {
        /** While paying to book isn't in the app, neither is this. */
        val offered: Boolean = flags.paidSchedulingEnabled

        private val _ui = MutableStateFlow(FinishPayingUi())
        val ui: StateFlow<FinishPayingUi> = _ui.asStateFlow()

        private val _checkout = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** Asks the screen for the card sheet, with the payment's client secret. */
        val checkout: SharedFlow<String> = _checkout.asSharedFlow()

        private val _changed = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** The booking isn't what it was: its page reads it again. */
        val changed: SharedFlow<Unit> = _changed.asSharedFlow()

        fun pay(manageToken: String) {
            if (_ui.value.busy) return
            _ui.value = FinishPayingUi(busy = true)
            viewModelScope.launch {
                when (val result = repo.payForBooking(manageToken)) {
                    is NetworkResult.Success -> {
                        _ui.value = FinishPayingUi()
                        val secret = result.data.clientSecret
                        // Nothing left to pay: it went through the first time.
                        if (secret == null) _changed.emit(Unit) else _checkout.emit(secret)
                    }
                    is NetworkResult.Failure -> refused(result.error)
                }
            }
        }

        fun onCheckoutOutcome(
            manageToken: String,
            outcome: CheckoutOutcome,
        ) {
            when (outcome) {
                CheckoutOutcome.Paid -> {
                    _ui.value = FinishPayingUi(busy = true)
                    viewModelScope.launch { settle(manageToken) }
                }
                CheckoutOutcome.Canceled -> Unit
                is CheckoutOutcome.Declined -> _ui.value = FinishPayingUi(error = outcome.message ?: "Your card was declined.")
            }
        }

        private suspend fun settle(manageToken: String) {
            when (val result = repo.confirmBookingPayment(manageToken)) {
                is NetworkResult.Success -> {
                    _ui.value = FinishPayingUi()
                    _changed.emit(Unit)
                }
                is NetworkResult.Failure -> refused(result.error)
            }
        }

        /** Why, in the server's words; the page is read again, since the time may have been let go. */
        private suspend fun refused(error: NetworkError) {
            val said = (error as? NetworkError.Forbidden)?.reason ?: (errors.decode(error) as? SchedulingError.Generic)?.message
            _ui.value = FinishPayingUi(error = said ?: CANNOT_CHECK)
            _changed.emit(Unit)
        }

        private companion object {
            const val CANNOT_CHECK = "We couldn't check your payment yet. Try again in a moment."
        }
    }

/** "Pay $60.00" on a booking that waits to be paid for, with the card sheet behind it. */
@Composable
internal fun FinishPaying(
    manageToken: String,
    payNowText: String,
    onChanged: () -> Unit,
    modifier: Modifier = Modifier,
    /** They tapped Pay to get here: the card sheet comes up at once, this one time. */
    startNow: Boolean = false,
    onStarted: () -> Unit = {},
    viewModel: FinishPayingViewModel = hiltViewModel(key = "finishPaying-$manageToken"),
) {
    if (!viewModel.offered) return
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val changed by rememberUpdatedState(onChanged)
    val paymentSheet =
        rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(manageToken, StripePaymentSheets.checkoutOutcome(result)) }
    LaunchedEffect(viewModel) {
        viewModel.checkout.collect { clientSecret ->
            paymentSheet.presentWithPaymentIntent(
                paymentIntentClientSecret = clientSecret,
                configuration = StripePaymentSheets.paymentConfiguration(context = context, customerId = null, ephemeralKey = null),
            )
        }
    }
    LaunchedEffect(viewModel) { viewModel.changed.collect { changed() } }
    LaunchedEffect(startNow) {
        if (startNow) {
            onStarted()
            viewModel.pay(manageToken)
        }
    }
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PrimaryButton(
            title = "Pay $payNowText",
            onClick = { viewModel.pay(manageToken) },
            isLoading = ui.busy,
            modifier = Modifier.testTag("booking.finishPaying"),
        )
        ui.error?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.error) }
    }
}
