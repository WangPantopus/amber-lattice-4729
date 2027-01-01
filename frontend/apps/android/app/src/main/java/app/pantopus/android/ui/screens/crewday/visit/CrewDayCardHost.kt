package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleStartEffect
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
    // An approval that comes while this page isn't in front waits: the visit is read anew before the bank is asked.
    LifecycleStartEffect(viewModel) {
        viewModel.pageInFront(true)
        onStopOrDispose { viewModel.pageInFront(false) }
    }
    LaunchedEffect(ask) {
        when (val now = ask) {
            is CrewDayCardAsk.Form -> {
                viewModel.cardAskShown()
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
                            allowGooglePay = false,
                        ),
                )
            }
            is CrewDayCardAsk.Bank -> {
                openBank(now.approve)
                viewModel.cardAskShown()
            }
            null -> Unit
        }
    }
}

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
