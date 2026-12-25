@file:Suppress("MagicNumber", "PackageNaming", "FunctionNaming", "LongMethod")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.wallet.personmoney.AdultConfirmNotice
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

/**
 * A09.4 invoice detail. The invoice is read from
 * `GET api/businesses/invoices/{id}`; the "Pay" CTA runs the real
 * pay → PaymentSheet → confirm sequence. PaymentSheet (created in composition
 * — it registers an ActivityResult launcher) collects the card + handles SCA,
 * and the outcome drives a success / not confirmed yet / declined / canceled
 * toast. On success the VM confirms with the backend and re-reads the invoice,
 * so the paid frame is whatever the server says it is.
 */
@Composable
fun InvoiceDetailScreen(
    onBack: () -> Unit = {},
    viewModel: InvoiceDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val paymentStatus by viewModel.paymentStatus.collectAsStateWithLifecycle()
    val tip by viewModel.tip.collectAsStateWithLifecycle()
    val review by viewModel.review.collectAsStateWithLifecycle()
    val adultAsk by viewModel.adultAsk.collectAsStateWithLifecycle()
    val toastController = remember { ToastController() }
    val context = LocalContext.current

    val paymentSheet =
        rememberPaymentSheet { result ->
            viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result))
        }

    LaunchedEffect(Unit) { viewModel.load() }
    var confirmDecline by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.notice.collect { toastController.info(it) } }
    LaunchedEffect(Unit) {
        viewModel.events.collect { event ->
            when (event) {
                is InvoiceDetailEvent.PresentCheckout ->
                    paymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.params.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.params.customer,
                                ephemeralKey = event.params.ephemeralKey,
                                publishableKey = event.params.publishableKey,
                            ),
                    )
            }
        }
    }

    // Surface the post-checkout result as a (self-dismissing) toast. The
    // status itself sticks until the next pay() so the checkout.* marker stays
    // assertable by UI tests.
    LaunchedEffect(paymentStatus) {
        when (val status = paymentStatus) {
            is InvoicePaymentStatus.Paid -> toastController.success("Payment complete.")
            is InvoicePaymentStatus.Unconfirmed -> toastController.info(PAYMENT_UNCONFIRMED)
            is InvoicePaymentStatus.Canceled -> toastController.info("Payment canceled.")
            is InvoicePaymentStatus.Declined -> toastController.error(status.message)
            else -> Unit
        }
    }

    Box(modifier = Modifier.fillMaxSize().testTag("checkout.paymentSheet")) {
        ContentDetailShell(
            state = state,
            onBack = onBack,
            onPrimaryAction = {
                if (viewModel.onlyShares()) context.shareText(viewModel.shareSummary(), "Share invoice") else viewModel.pay()
            },
            // Only the paid dock carries a secondary button ("Share") —
            // the due dock's secondary slot is null.
            // The paid dock's Share, or a person's request's Decline (asked first: it can't be undone).
            onSecondaryAction = {
                if (viewModel.canDecline()) confirmDecline = true else context.shareText(viewModel.shareSummary(), "Share invoice")
            },
            onRetry = { viewModel.refresh() },
            onMessageCounterparty = null,
            scrollFooter = {
                // A person's request, when Pay asked for it: the server's sentence and "I'm 18 or older", as in the chat's sheet.
                adultAsk?.let { ask -> InvoiceAdultAskNotice(ask = ask, onConfirm = viewModel::confirmAdult) }
                // Wave A: an invoice that offers a tip asks for a choice before Pay (none chosen at first).
                tip?.let { state ->
                    InvoiceTipSelector(
                        state = state,
                        onSelect = viewModel::selectTip,
                        onCustomText = viewModel::setCustomTip,
                        onQuoteCustom = viewModel::quoteCustomTip,
                    )
                }
                // Growth G2.3: a paid invoice asks its payer for a verified review, in place.
                review?.let { state ->
                    InvoiceReviewCard(
                        state = state,
                        onRate = viewModel::setReviewRating,
                        onComment = viewModel::setReviewComment,
                        onPost = viewModel::postReview,
                    )
                }
            },
        )
        if (confirmDecline) {
            AlertDialog(
                onDismissRequest = { confirmDecline = false },
                title = { Text("Decline this request?") },
                text = { Text("They'll see that you declined it.") },
                confirmButton = {
                    TextButton(
                        onClick = {
                            confirmDecline = false
                            viewModel.decline()
                        },
                        modifier = Modifier.testTag("invoiceDetail.decline"),
                    ) { Text("Decline") }
                },
                dismissButton = { TextButton(onClick = { confirmDecline = false }) { Text("Not now") } },
            )
        }
        PaymentResultMarker(paymentStatus)
        ToastHost(controller = toastController)
    }
}

/** The payment may have gone through, so nothing is claimed either way. The same words as iOS's. */
private const val PAYMENT_UNCONFIRMED = "We couldn't confirm this payment yet. Check the invoice before paying again."

/** How far past the notice the page scrolls, so the dock over the page's foot doesn't cover it. */
private val DockClearance = 120.dp

/** "I'm 18 or older" under a person's request. It appears at the foot of the page, so it is scrolled clear of the dock. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun InvoiceAdultAskNotice(
    ask: InvoiceAdultAsk,
    onConfirm: () -> Unit,
) {
    val intoView = remember { BringIntoViewRequester() }
    var height by remember { mutableIntStateOf(0) }
    val clearance = with(LocalDensity.current) { DockClearance.toPx() }
    LaunchedEffect(height) { if (height > 0) intoView.bringIntoView(Rect(0f, 0f, 1f, height + clearance)) }
    Box(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .bringIntoViewRequester(intoView)
                .onSizeChanged { height = it.height },
    ) {
        AdultConfirmNotice(tag = "invoiceDetail.adult", isLoading = ask.confirming, onConfirm = onConfirm, body = ask.message)
    }
}

/** Invisible test anchor that mirrors the last terminal checkout outcome. */
@Composable
private fun PaymentResultMarker(status: InvoicePaymentStatus) {
    val tag =
        when (status) {
            is InvoicePaymentStatus.Paid -> "checkout.paySuccess"
            is InvoicePaymentStatus.Unconfirmed -> "checkout.payUnconfirmed"
            is InvoicePaymentStatus.Declined -> "checkout.payDeclined"
            is InvoicePaymentStatus.Canceled -> "checkout.cancel"
            else -> null
        }
    if (tag != null) {
        Box(modifier = Modifier.size(0.dp).testTag(tag))
    }
}
