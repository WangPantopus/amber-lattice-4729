package app.pantopus.android.ui.screens.crewday.visit

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.crewday.CrewDayApproveDto
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.Stripe
import com.stripe.android.model.ConfirmPaymentIntentParams
import com.stripe.android.model.StripeIntent
import com.stripe.android.payments.paymentlauncher.PaymentResult
import com.stripe.android.payments.paymentlauncher.rememberPaymentLauncher
import com.stripe.android.paymentsheet.PaymentSheetResult
import com.stripe.android.paymentsheet.rememberPaymentSheet
import com.stripe.android.retrievePaymentIntent

/**
 * Stripe for a visit: its own form to save a card, and, when the bank asks, the bank's page to approve one payment with the
 * card already saved. The card's details never pass through the app.
 */
@Composable
internal fun CrewDayCardHost(viewModel: CrewDayVisitViewModel) {
    val ask by viewModel.cardAsk.collectAsStateWithLifecycle()
    CheckCrewWallet(viewModel.wallet)
    // An approval that comes while this page isn't in front waits: the visit is read anew before the bank is asked.
    LifecycleResumeEffect(viewModel) {
        viewModel.pageInFront(true)
        viewModel.openLateBankPage()
        onPauseOrDispose { viewModel.pageInFront(false) }
    }
    val guard =
        remember(viewModel) {
            CrewDayCardGuard(
                wallet = viewModel.wallet,
                asks = { viewModel.cardAsk.value === it },
                opens = viewModel::presentForm,
                leaves = { if (viewModel.cardAsk.value === it) viewModel.leaveCard() },
            )
        }
    val context = LocalContext.current.applicationContext
    val bankEnded = { result: CrewDayCardResult -> viewModel.bankEnded(result) { it.isCanceled(context) } }
    CrewDayCardHost(ask, viewModel::cardAskShown, viewModel::cardFormEnded, bankEnded, guard)
}

private val CrewDayApproveDto.stripeKey: String get() = publishableKey?.takeIf { it.isNotBlank() } ?: BuildConfig.STRIPE_PUBLISHABLE_KEY

/** Stripe itself says that this payment was canceled. Without an answer nobody knows, and that is no yes. */
private suspend fun CrewDayApproveDto.isCanceled(context: Context): Boolean =
    runCatching {
        Stripe(context, stripeKey).retrievePaymentIntent(clientSecret).status == StripeIntent.Status.Canceled
    }.getOrDefault(false)

/** The form only ever saves a card here; nothing is paid with it yet. */
private const val NOT_SAVED = "Your card couldn't be saved. Please try again."

/**
 * The same for a card that isn't a visit's yet; [ask] is what Stripe is asked for next. What the server says of the ways to pay counts here
 * too: its explanation stands first, and without a [guard] no wallet it lists can be offered, so the form takes a typed card only.
 */
@Composable
internal fun CrewDayCardHost(
    ask: CrewDayCardAsk?,
    onShown: () -> Unit,
    onForm: (CrewDayCardResult) -> Unit,
    onBank: (CrewDayCardResult) -> Unit = {},
    guard: CrewDayCardGuard? = null,
) {
    val context = LocalContext.current
    val notice = (ask as? CrewDayCardAsk.Form)?.setup?.payWith?.text
    var continued by remember(ask) { mutableStateOf(false) }
    val review = !continued && !notice.isNullOrBlank()
    if (review) {
        CrewWalletNotice(
            notice.orEmpty(),
            onContinue = { continued = true },
            onLeave = {
                if (guard != null) {
                    ask?.let(guard.leaves)
                } else {
                    onShown()
                    onForm(CrewDayCardResult.Left)
                }
            },
        )
    }
    val form =
        rememberPaymentSheet { result ->
            onForm(
                when (result) {
                    is PaymentSheetResult.Completed -> CrewDayCardResult.Done
                    is PaymentSheetResult.Canceled -> CrewDayCardResult.Left
                    is PaymentSheetResult.Failed -> CrewDayCardResult.Refused(StripePaymentSheets.said(result.error, NOT_SAVED))
                },
            )
        }
    val approve = (ask as? CrewDayCardAsk.Bank)?.approve
    val openBank = rememberBank(approve?.publishableKey, onBank)
    LaunchedEffect(ask, review) {
        if (review || ask == null || guard?.asks?.invoke(ask) == false) return@LaunchedEffect
        when (ask) {
            is CrewDayCardAsk.Form -> {
                val rechecked = ask.recheck(context, guard?.wallet)
                if (guard?.opens?.invoke(ask) == false) return@LaunchedEffect
                if (guard == null) onShown()
                // The person agrees to save a card "for this visit only": a card from another visit, or the one just
                // declined, is never offered here, so the form always starts empty.
                form.presentWithSetupIntent(
                    setupIntentClientSecret = ask.setup.clientSecret,
                    configuration = ask.configuration(context, rechecked),
                )
            }
            is CrewDayCardAsk.Bank -> {
                openBank(ask.approve)
                onShown()
            }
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
