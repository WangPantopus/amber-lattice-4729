package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.crewday.CrewDayApproveDto
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.model.ConfirmPaymentIntentParams
import com.stripe.android.payments.paymentlauncher.PaymentResult
import com.stripe.android.payments.paymentlauncher.rememberPaymentLauncher
import com.stripe.android.paymentsheet.PaymentSheetResult
import com.stripe.android.paymentsheet.rememberPaymentSheet

/**
 * Stripe for a visit: its own form to save a card, and, when the bank asks, the bank's page to approve one payment with the
 * card already saved. The card's details never pass through the app.
 */
@Composable
internal fun CrewDayCardHost(viewModel: CrewDayVisitViewModel) {
    val context = LocalContext.current
    val ask by viewModel.cardAsk.collectAsStateWithLifecycle()
    val form =
        rememberPaymentSheet { result ->
            viewModel.cardFormEnded(
                when (result) {
                    is PaymentSheetResult.Completed -> CrewDayCardResult.Done
                    is PaymentSheetResult.Canceled -> CrewDayCardResult.Left
                    is PaymentSheetResult.Failed -> CrewDayCardResult.Refused(StripePaymentSheets.said(result.error))
                },
            )
        }
    val approve = (ask as? CrewDayCardAsk.Bank)?.approve
    val openBank = rememberBank(approve?.publishableKey, viewModel::bankEnded)
    // LOCAL BUILD ONLY, never in a pull request: the rig's stand-ins for Stripe can't fill in Stripe's own form or a bank's page.
    var rigForm by remember { mutableStateOf<String?>(null) }
    rigForm?.let { label ->
        RigPage("Stand-in for Stripe's form", label, "Rig: decline") { result ->
            rigForm = null
            viewModel.cardFormEnded(result)
        }
    }
    var rigBank by remember { mutableStateOf(false) }
    if (rigBank) {
        RigPage("Stand-in for the bank's page", "Rig: approved", "Rig: not approved") { result ->
            rigBank = false
            viewModel.bankEnded(result)
        }
    }
    LaunchedEffect(ask) {
        when (val now = ask) {
            is CrewDayCardAsk.Form -> {
                viewModel.cardAskShown()
                if (now.setup.clientSecret.endsWith("_secret_local")) {
                    rigForm = now.button
                    return@LaunchedEffect
                }
                // The person agrees to save a card "for this visit only": a card from another visit, or the one just
                // declined, is never offered here, so the form always starts empty.
                form.presentWithSetupIntent(
                    setupIntentClientSecret = now.setup.clientSecret,
                    configuration =
                        StripePaymentSheets.paymentConfiguration(
                            context = context,
                            customerId = null,
                            ephemeralKey = null,
                            publishableKey = now.setup.publishableKey,
                            buttonLabel = now.button,
                        ),
                )
            }
            is CrewDayCardAsk.Bank -> {
                if (now.approve.clientSecret.endsWith("_secret_local")) rigBank = true else openBank(now.approve)
                viewModel.cardAskShown()
            }
            null -> Unit
        }
    }
}

/** LOCAL BUILD ONLY. */
@Composable
private fun RigPage(
    title: String,
    yes: String,
    no: String,
    onEnd: (CrewDayCardResult) -> Unit,
) = AlertDialog(
    onDismissRequest = { onEnd(CrewDayCardResult.Left) },
    title = { Text(title) },
    confirmButton = { TextButton({ onEnd(CrewDayCardResult.Done) }) { Text(yes) } },
    dismissButton = { TextButton({ onEnd(CrewDayCardResult.Refused(null)) }) { Text(no) } },
)

/** The bank's own approval of one payment, with the card the household chose. */
@Composable
private fun rememberBank(
    publishableKey: String?,
    onEnded: (CrewDayCardResult) -> Unit,
): (CrewDayApproveDto) -> Unit {
    val key = publishableKey?.takeIf { it.isNotBlank() } ?: BuildConfig.STRIPE_PUBLISHABLE_KEY
    val launcher =
        rememberPaymentLauncher(publishableKey = key) { result ->
            onEnded(
                when (result) {
                    is PaymentResult.Completed -> CrewDayCardResult.Done
                    is PaymentResult.Canceled -> CrewDayCardResult.Left
                    is PaymentResult.Failed -> CrewDayCardResult.Refused(result.throwable.localizedMessage)
                },
            )
        }
    return { approve ->
        launcher.confirm(ConfirmPaymentIntentParams.createWithPaymentMethodId(approve.paymentMethodId, approve.clientSecret))
    }
}
