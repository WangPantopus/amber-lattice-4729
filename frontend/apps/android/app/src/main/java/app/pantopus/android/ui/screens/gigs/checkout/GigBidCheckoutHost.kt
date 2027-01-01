@file:Suppress("PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.gigs.checkout

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.paymentsheet.rememberPaymentSheet
import java.util.Locale

/** Shared recovery controls for detail, offers and mail. Closing retains server progress. */
@Composable
fun GigBidCheckoutHost(coordinator: GigBidCheckoutCoordinator) {
    val state by coordinator.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(coordinator, lifecycle) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) coordinator.checkIdentity()
            }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            coordinator.dismiss()
        }
    }
    val presentation = state.presentation
    if (presentation != null) {
        key(presentation.token) {
            var agreed by remember { mutableStateOf(state.asked) }
            if (agreed) {
                GigBidSheet(presentation, coordinator, state.amountCents)
            } else {
                HoldFirst(state, presentation, coordinator) { agreed = true }
            }
        }
    } else if (state.phase != GigBidCheckoutPhase.Idle) {
        val terminal = state.phase in listOf(GigBidCheckoutPhase.Accepted, GigBidCheckoutPhase.Canceled)
        AlertDialog(
            modifier = Modifier.testTag("gigBidCheckout.recovery"),
            onDismissRequest = { if (!state.busy) coordinator.dismiss() },
            title = {
                Text(if (terminal) "Payment progress" else "${coordinator.offerWord().replaceFirstChar { it.uppercase() }} payment")
            },
            text = {
                Column {
                    state.amountCents?.let { Text("Agreed amount: $${String.format(Locale.US, "%.2f", it / 100.0)}") }
                    Text(state.message ?: "Confirming payment progress…")
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !state.busy,
                    onClick = { if (terminal) coordinator.dismiss() else coordinator.retry() },
                    modifier = Modifier.testTag("gigBidCheckout.retry"),
                ) {
                    Text(
                        when {
                            terminal -> "Done"
                            state.busy -> "Confirming…"
                            state.phase == GigBidCheckoutPhase.RetryFinalize -> "Retry confirmation"
                            state.phase == GigBidCheckoutPhase.RetryCancel -> "Retry cancellation"
                            else -> "Resume payment"
                        },
                    )
                }
            },
            dismissButton = {
                if (!terminal) {
                    TextButton(
                        enabled = !state.busy,
                        onClick = coordinator::cancel,
                        modifier = Modifier.testTag("gigBidCheckout.cancel"),
                    ) { Text("Cancel payment setup") }
                }
            },
        )
    }
}

private fun moneyOf(cents: Int?): String = cents?.let { "$${String.format(Locale.US, "%.2f", it / 100.0)}" } ?: "the amount"

/** What a hold means, before the card. The same words as on the website. */
internal const val HOLD_WORDS =
    "It’s held on your card now, and charged when you confirm the work. If you don’t answer or report a problem " +
        "within three days after it’s marked done, it counts as confirmed."

/** Before the card form: for whom, how much, and what a hold means. */
@Composable
private fun HoldFirst(
    state: GigBidCheckoutState,
    presentation: GigBidCheckoutPresentation,
    coordinator: GigBidCheckoutCoordinator,
    onAgree: () -> Unit,
) {
    val amount = moneyOf(state.amountCents)
    val stop = { coordinator.onSheetResult(presentation.token, CheckoutOutcome.Canceled) }
    AlertDialog(
        modifier = Modifier.testTag("gigBidCheckout.holdFirst"),
        onDismissRequest = stop,
        title = { Text(state.helperName?.let { "Hold $amount for $it?" } ?: "Hold $amount?") },
        text = { Text(HOLD_WORDS) },
        confirmButton = { TextButton(onClick = onAgree, modifier = Modifier.testTag("gigBidCheckout.holdFirst.go")) { Text("Go on") } },
        dismissButton = { TextButton(onClick = stop) { Text("Not now") } },
    )
}

@Composable
private fun GigBidSheet(
    presentation: GigBidCheckoutPresentation,
    coordinator: GigBidCheckoutCoordinator,
    amountCents: Int?,
) {
    val context = LocalContext.current
    // This immutable token belongs to this launcher's callback even if another
    // bid or account later opens a new PaymentSheet.
    val token = presentation.token
    val sheet = rememberPaymentSheet { result -> coordinator.onSheetResult(token, StripePaymentSheets.checkoutOutcome(result)) }
    LaunchedEffect(token) {
        if (!coordinator.claimPresentation(token)) return@LaunchedEffect
        try {
            sheet.presentWithPaymentIntent(
                paymentIntentClientSecret = presentation.params.clientSecret.orEmpty(),
                configuration =
                    StripePaymentSheets.paymentConfiguration(
                        context,
                        presentation.params.customer,
                        presentation.params.ephemeralKey,
                        presentation.params.publishableKey,
                        // Not "Pay": the money is only held until the work is confirmed.
                        buttonLabel = amountCents?.let { "Hold ${moneyOf(it)}" },
                    ),
            )
        } catch (_: IllegalStateException) {
            coordinator.presentationFailed(token)
        } catch (_: IllegalArgumentException) {
            coordinator.presentationFailed(token)
        }
    }
}
