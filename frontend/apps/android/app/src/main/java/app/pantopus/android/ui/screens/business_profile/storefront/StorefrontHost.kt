@file:Suppress("PackageNaming", "LongParameterList")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.ui.screens.phone_verify.PhoneVerifySheet
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.paymentsheet.rememberPaymentSheet

/**
 * The checkout over whatever screen holds the bag (a business's page, a Moment): its sheet, and Stripe's card sheet, which
 * has to belong to the screen rather than to the sheet's own window.
 */
@Composable
internal fun StorefrontCheckoutHost(
    open: Boolean,
    businessId: String,
    businessName: String,
    commerce: StorefrontCommerceDto?,
    places: StorefrontPlaces,
    onClose: () -> Unit,
    /** An order reached the business: opens its tracker. */
    onPlaced: (orderId: String) -> Unit,
    onVerify: () -> Unit,
    /** Something in the bag sold out meanwhile: the page under it reads its items again. */
    onSoldOut: () -> Unit = {},
    /** The start of a pickup window a link asked for; chosen while the store still offers it. */
    pickupAt: String? = null,
    /** What a link asked for that couldn't go in: said here, over the page nobody would read it. */
    missing: String? = null,
    viewModel: StorefrontCheckoutViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var verifiesPhone by rememberSaveable { mutableStateOf(false) }
    var choosing by remember(businessId) { mutableStateOf<BagLine?>(null) }
    val paymentSheet = rememberPaymentSheet { viewModel.onOutcome(StripePaymentSheets.checkoutOutcome(it)) }
    val placed by rememberUpdatedState(onPlaced)
    val close by rememberUpdatedState(onClose)
    val gone by rememberUpdatedState(onSoldOut)
    LaunchedEffect(open, businessId) {
        if (open) viewModel.open(businessId, businessName, commerce, places, pickupAt) else viewModel.close()
    }
    // The page under the bag was read again: what is sold where may have changed.
    LaunchedEffect(open, places) { if (open) viewModel.know(places) }
    LaunchedEffect(viewModel) {
        viewModel.placed.collect { orderId ->
            close()
            placed(orderId)
        }
    }
    LaunchedEffect(viewModel) { viewModel.soldOut.collect { gone() } }
    val sheet = ui.sheet
    LaunchedEffect(sheet) {
        val params = sheet ?: return@LaunchedEffect
        viewModel.sheetShown()
        paymentSheet.presentWithPaymentIntent(
            paymentIntentClientSecret = params.clientSecret.orEmpty(),
            configuration =
                StripePaymentSheets.paymentConfiguration(
                    context = context,
                    customerId = params.stripeCustomerId,
                    ephemeralKey = params.ephemeralKeySecret,
                    publishableKey = params.publishableKey,
                    // The sheet's button is the one that orders.
                    buttonLabel = ui.dueText?.let { "Place order · $it" },
                ),
        )
    }
    if (open) {
        StorefrontCheckoutSheet(
            ui = ui,
            viewModel = viewModel,
            // Closed first, so that where a delivery goes is forgotten with it.
            onDismiss = {
                if (!ui.placing) {
                    viewModel.close()
                    onClose()
                }
            },
            exits = viewModel.exits(onClose, onVerify),
            onVerifyPhone = { verifiesPhone = true },
            onChooseAgain = { choosing = it },
            missing = missing,
        )
        choosing?.let { line ->
            StorefrontChooseAgain(businessId, line, places, onDone = { choosing = null })
        }
        if (verifiesPhone) {
            PhoneVerifySheet(
                why =
                    "Then you can pay ${businessName.ifBlank { "the store" }} ${ui.payAtPickupWhen}. " +
                        "We send you a code; it takes about 30 seconds.",
                onDismiss = { verifiesPhone = false },
                onVerified = {
                    verifiesPhone = false
                    viewModel.phoneVerified()
                },
            )
        }
    }
}

/** A bag that can't be brought as it is opens for a delivery again the next time. */
private fun StorefrontCheckoutViewModel.exits(
    onClose: () -> Unit,
    onVerify: () -> Unit,
): BagExits {
    fun leaving(then: () -> Unit): () -> Unit =
        {
            delivery.nextTime()
            close()
            then()
        }
    return BagExits(onVerify = onVerify, onMore = leaving(onClose), onHomes = leaving(onVerify))
}
