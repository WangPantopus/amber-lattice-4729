@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import app.pantopus.android.data.businesses.mayPassLater
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Under the button while a payment the card sheet took hasn't been heard of yet (the founder's words, Dec 8). */
internal const val PAYMENT_UNHEARD = "We haven't heard back about your payment yet. Check again in a moment — you won't be charged twice."

/** [unheard]: the card sheet took the payment and the server couldn't say yet; the button reads "Check again". */
data class FinishPayingUi(val busy: Boolean = false, val error: String? = null, val unheard: Boolean = false)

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

        private val _checkout = MutableStateFlow<String?>(null)

        /**
         * The payment whose card sheet is to come up, by its client secret. It waits here until the screen has shown it,
         * so an answer that lands while the phone is being turned isn't lost.
         */
        val checkout: StateFlow<String?> = _checkout.asStateFlow()

        private val _changed = MutableStateFlow(false)

        /** The booking isn't what it was: its page reads it again, once it is there to do so. */
        val changed: StateFlow<Boolean> = _changed.asStateFlow()

        private var payJob: Job? = null
        private var settleJob: Job? = null
        private var asked = false

        /** The card sheet said it went through: "not complete yet" isn't a no. */
        private var cardTaken = false

        /**
         * The page came up with something still to pay. The card may have gone through just before the app was closed, so
         * the server is asked once; until it says yes nothing here changes.
         */
        fun askOnce(manageToken: String) {
            if (asked || !offered) return
            asked = true
            viewModelScope.launch { if (repo.confirmBookingPayment(manageToken) is NetworkResult.Success) _changed.value = true }
        }

        fun pay(manageToken: String) {
            if (_ui.value.busy) return
            _ui.value = FinishPayingUi(busy = true)
            payJob =
                viewModelScope.launch {
                    when (val result = repo.payForBooking(manageToken)) {
                        is NetworkResult.Success -> {
                            _ui.value = FinishPayingUi()
                            val secret = result.data.clientSecret
                            // Nothing left to pay: it went through the first time.
                            if (secret == null) _changed.value = true else _checkout.value = secret
                        }
                        is NetworkResult.Failure -> refused(result.error)
                    }
                }
        }

        fun checkoutShown() {
            _checkout.value = null
        }

        fun changeSeen() {
            _changed.value = false
        }

        /**
         * The page was left. An answer to Pay still on its way opens no card sheet the next time the page is up, and
         * what went wrong isn't said again there. A payment that is being checked goes on being checked.
         */
        fun left() {
            payJob?.cancel()
            _checkout.value = null
            _ui.value = FinishPayingUi(busy = settleJob?.isActive == true, unheard = _ui.value.unheard)
        }

        /** "Check again": asks the server about the payment the card sheet took. Charges nothing. */
        fun checkAgain(manageToken: String) {
            if (_ui.value.busy) return
            _ui.value = FinishPayingUi(busy = true, unheard = true)
            settleJob = viewModelScope.launch { settle(manageToken) }
        }

        fun onCheckoutOutcome(
            manageToken: String,
            outcome: CheckoutOutcome,
        ) {
            when (outcome) {
                CheckoutOutcome.Paid -> {
                    cardTaken = true
                    _ui.value = FinishPayingUi(busy = true)
                    settleJob = viewModelScope.launch { settle(manageToken) }
                }
                CheckoutOutcome.Canceled -> Unit
                is CheckoutOutcome.Declined -> {
                    // A lost answer reads as an error too: the server says before it can be paid again.
                    _ui.value = FinishPayingUi(busy = true)
                    settleJob = viewModelScope.launch { settleDeclined(manageToken, outcome.message ?: "Your card was declined.") }
                }
            }
        }

        private suspend fun settle(manageToken: String) {
            when (val result = repo.confirmBookingPayment(manageToken)) {
                is NetworkResult.Success -> {
                    _ui.value = FinishPayingUi()
                    _changed.value = true
                }
                // No answer, the server couldn't check, or "hasn't gone through yet": it hasn't been heard of yet, and asking
                // again is safe. A refusal (the time was let go…) says why.
                is NetworkResult.Failure ->
                    if (!cardTaken && notComplete(result.error)) {
                        // The sheet ended with an error and the server says nothing was taken: it can be paid again.
                        _ui.value = FinishPayingUi()
                        _changed.value = true
                    } else if (notHeardYet(result.error)) {
                        _ui.value = FinishPayingUi(unheard = true)
                        _changed.value = true
                    } else {
                        refused(result.error)
                    }
            }
        }

        private suspend fun settleDeclined(
            manageToken: String,
            message: String,
        ) {
            when (val result = repo.confirmBookingPayment(manageToken)) {
                is NetworkResult.Success -> {
                    _ui.value = FinishPayingUi()
                    _changed.value = true
                }
                is NetworkResult.Failure ->
                    _ui.value =
                        if (result.error.mayPassLater) FinishPayingUi(unheard = true) else FinishPayingUi(error = message)
            }
        }

        private fun notHeardYet(error: NetworkError): Boolean = (error.code ?: HTTP_SERVER_ERROR) >= HTTP_SERVER_ERROR || notComplete(error)

        private fun notComplete(error: NetworkError): Boolean =
            (errors.decode(error) as? SchedulingError.Generic)?.code == PAYMENT_NOT_COMPLETE

        /** Why, in the server's words; the page is read again, since the time may have been let go. */
        private fun refused(error: NetworkError) {
            val said = (error as? NetworkError.Forbidden)?.reason ?: (errors.decode(error) as? SchedulingError.Generic)?.message
            _ui.value = FinishPayingUi(error = said ?: CANNOT_CHECK)
            _changed.value = true
        }

        private companion object {
            const val HTTP_SERVER_ERROR = 500
            const val PAYMENT_NOT_COMPLETE = "PAYMENT_NOT_COMPLETE"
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
    val checkout by viewModel.checkout.collectAsStateWithLifecycle()
    val bookingChanged by viewModel.changed.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val changed by rememberUpdatedState(onChanged)
    val paymentSheet =
        rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(manageToken, StripePaymentSheets.checkoutOutcome(result)) }
    LaunchedEffect(checkout) {
        checkout?.let { clientSecret ->
            viewModel.checkoutShown()
            paymentSheet.presentWithPaymentIntent(
                paymentIntentClientSecret = clientSecret,
                configuration = StripePaymentSheets.paymentConfiguration(context = context, customerId = null, ephemeralKey = null),
            )
        }
    }
    LaunchedEffect(bookingChanged) {
        if (bookingChanged) {
            viewModel.changeSeen()
            changed()
        }
    }
    // Turning the phone takes the page away for a moment; only leaving it does what leaving does.
    val activity = context.activity()
    DisposableEffect(viewModel) {
        onDispose { if (activity?.isChangingConfigurations != true) viewModel.left() }
    }
    LaunchedEffect(startNow) {
        if (startNow) {
            onStarted()
            viewModel.pay(manageToken)
        } else {
            viewModel.askOnce(manageToken)
        }
    }
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PrimaryButton(
            title = if (ui.unheard) "Check again" else "Pay $payNowText",
            onClick = { if (ui.unheard) viewModel.checkAgain(manageToken) else viewModel.pay(manageToken) },
            isLoading = ui.busy,
            modifier = Modifier.testTag("booking.finishPaying"),
        )
        ui.error?.let { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.error) }
        if (ui.unheard && !ui.busy) Text(text = PAYMENT_UNHEARD, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
    }
}
