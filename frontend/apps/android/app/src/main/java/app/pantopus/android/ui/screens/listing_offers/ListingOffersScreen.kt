@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.listing_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferUserDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.trades.TradeListRoutes
import app.pantopus.android.ui.screens.trades.rememberTradeList
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSheetContent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

/** Test tag on the listing-offers root container. */
const val LISTING_OFFERS_TAG = "listing-offers"

/**
 * T5.3.4 — Listing offers. Thin wrapper around [ListOfRowsScreen]. No
 * tabs, no FAB, listing-context header card pinned above the flat offer
 * list. Counter actions surface a half-sheet that the seller fills in
 * before the POST hits the backend.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListingOffersScreen(
    onBack: () -> Unit,
    onShareListing: () -> Unit = {},
    onOpenBuyer: (ListingOfferUserDto) -> Unit = {},
    /** "Message buyer" on an accepted or completed offer: the host opens the chat with that buyer. */
    onMessageBuyer: (ListingOfferDto) -> Unit = {},
    onEditPrice: () -> Unit = {},
    /** Where the cards of trades about this item lead. */
    tradeRoutes: TradeListRoutes? = null,
    viewModel: ListingOffersViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val topBarAction by viewModel.topBarAction.collectAsStateWithLifecycle()
    val listingContext by viewModel.listingContext.collectAsStateWithLifecycle()
    val subtitle by viewModel.subtitle.collectAsStateWithLifecycle()
    val counterTarget by viewModel.counterTarget.collectAsStateWithLifecycle()
    val leaveReviewTarget by viewModel.leaveReviewTarget.collectAsStateWithLifecycle()
    val declineTarget by viewModel.declineTarget.collectAsStateWithLifecycle()
    val toastController = remember { ToastController() }
    ListingOfferCheckoutEffect(viewModel, onError = { toastController.error(it) })

    LaunchedEffect(Unit) {
        viewModel.bindCallbacks(
            onShareListing = onShareListing,
            onOpenBuyer = onOpenBuyer,
            onMessageBuyer = onMessageBuyer,
            onEditPrice = onEditPrice,
        )
        viewModel.load()
    }

    val trades =
        tradeRoutes?.let { routes ->
            rememberTradeList(viewModel.listingId, routes) { toastController.show(it) }
        }
    LaunchedEffect(trades?.keptFor) { viewModel.keptByTrade(trades?.keptFor) }

    Box(modifier = Modifier.fillMaxSize().testTag(LISTING_OFFERS_TAG)) {
        ListOfRowsScreen(
            title = "Listing offers",
            // With a trade to show, the list is not empty, though no money is offered.
            state = if (trades?.cards != null && state is ListOfRowsUiState.Empty) ListOfRowsUiState.Loaded(emptyList(), false) else state,
            beforeSections = if (trades?.keptFor != null) trades.cards else null,
            tail = if (trades?.keptFor == null) trades?.cards else null,
            onRefresh = { viewModel.refresh() },
            onEndReached = { viewModel.loadMoreIfNeeded() },
            topBarAction = topBarAction,
            onBack = onBack,
            listingContext = listingContext?.let { it.copy(offerCount = it.offerCount?.plus(trades?.count ?: 0)) },
            subtitle = subtitle,
        )

        val target = counterTarget
        if (target != null) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                modifier = Modifier.sheetKeyboardRules(),
                onDismissRequest = { viewModel.cancelCounter() },
                sheetState = sheetState,
                containerColor = PantopusColors.appSurface,
            ) {
                CounterOfferSheet(
                    target = target,
                    onCancel = { viewModel.cancelCounter() },
                    onConfirm = { amount, message -> viewModel.confirmCounter(amount, message) },
                )
            }
        }

        val reviewTarget = leaveReviewTarget
        if (reviewTarget != null) {
            val reviewSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                modifier = Modifier.sheetKeyboardRules(),
                onDismissRequest = { viewModel.cancelLeaveReview() },
                sheetState = reviewSheetState,
                containerColor = PantopusColors.appBg,
            ) {
                TransactionReviewSheetContent(
                    target = reviewTarget,
                    onSubmit = { draft -> viewModel.submitLeaveReview(draft) },
                    onClose = { viewModel.cancelLeaveReview() },
                )
            }
        }

        declineTarget?.let { offer ->
            DeclineOfferDialog(
                buyerName = ListingOffersViewModel.displayName(offer.buyer),
                onConfirm = { viewModel.confirmDecline() },
                onDismiss = { viewModel.cancelDecline() },
            )
        }

        ToastHost(controller = toastController)
    }
}

@Composable
private fun ListingOfferCheckoutEffect(
    viewModel: ListingOffersViewModel,
    onError: (String) -> Unit,
) {
    val context = LocalContext.current
    val paymentSheet =
        rememberPaymentSheet { result ->
            viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result))
        }
    LaunchedEffect(Unit) {
        viewModel.events.collect { event ->
            when (event) {
                is ListingOffersEvent.PresentCheckout ->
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
                is ListingOffersEvent.ShowError -> onError(event.message)
            }
        }
    }
}

/** "Decline" asks first: a declined offer can't be reopened. */
@Composable
private fun DeclineOfferDialog(
    buyerName: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Decline $buyerName's offer?") },
        text = { Text("A declined offer can't be reopened.") },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                modifier = Modifier.testTag("listingOffers.declineConfirm"),
            ) {
                Text("Decline", color = PantopusColors.error)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Keep offer") }
        },
    )
}

@Composable
private fun CounterOfferSheet(
    target: CounterSheetTarget,
    onCancel: () -> Unit,
    onConfirm: (Double, String?) -> Unit,
) {
    var amountText by remember {
        mutableStateOf(target.suggestedAmount?.let { kotlin.math.round(it).toInt().toString() } ?: "")
    }
    var messageText by remember { mutableStateOf("") }

    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        CounterOfferHeader(target)
        CounterAmountField(
            amountText = amountText,
            onAmountChange = { amountText = it },
        )
        CounterMessageField(
            messageText = messageText,
            onMessageChange = { messageText = it },
        )
        CounterOfferActions(
            amountText = amountText,
            messageText = messageText,
            onCancel = onCancel,
            onConfirm = onConfirm,
        )
        Spacer(Modifier.height(Spacing.s2))
    }
}

@Composable
private fun CounterOfferHeader(target: CounterSheetTarget) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = "Counter ${target.buyerName}'s offer",
            fontSize = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        target.originalAmount?.let {
            Text(
                text = "Original offer: ${ListingOffersViewModel.formatPrice(it)}",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun CounterAmountField(
    amountText: String,
    onAmountChange: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = "Your counter amount",
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Row(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .padding(Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = "$",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            BasicTextField(
                value = amountText,
                onValueChange = { value -> onAmountChange(value.filter { it.isDigit() || it == '.' }) },
                textStyle =
                    TextStyle(
                        color = PantopusColors.appText,
                        fontSize = 16.sp,
                    ),
                cursorBrush = SolidColor(PantopusColors.primary600),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth().testTag("counter-amount"),
            )
        }
    }
}

@Composable
private fun CounterMessageField(
    messageText: String,
    onMessageChange: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = "Optional message",
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Box(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .heightIn(min = 64.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .padding(Spacing.s3),
        ) {
            BasicTextField(
                value = messageText,
                onValueChange = onMessageChange,
                textStyle =
                    TextStyle(
                        color = PantopusColors.appText,
                        fontSize = 14.sp,
                    ),
                cursorBrush = SolidColor(PantopusColors.primary600),
                modifier = Modifier.fillMaxWidth().testTag("counter-message"),
            )
        }
    }
}

@Composable
private fun CounterOfferActions(
    amountText: String,
    messageText: String,
    onCancel: () -> Unit,
    onConfirm: (Double, String?) -> Unit,
) {
    val parsedAmount = amountText.toDoubleOrNull()
    val canSend = parsedAmount != null && parsedAmount > 0

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        CounterActionButton(
            label = "Cancel",
            testTag = "counter-cancel",
            backgroundColor = null,
            onClick = onCancel,
        )
        CounterActionButton(
            label = "Send counter",
            testTag = "counter-confirm",
            backgroundColor = if (canSend) PantopusColors.primary600 else PantopusColors.appTextMuted,
            onClick = { parsedAmount?.let { onConfirm(it, messageText.ifEmpty { null }) } },
            enabled = canSend,
        )
    }
}

@Composable
private fun RowScope.CounterActionButton(
    label: String,
    testTag: String,
    backgroundColor: Color?,
    onClick: () -> Unit,
    enabled: Boolean = true,
) {
    val shape = RoundedCornerShape(Radii.md)
    val colorModifier =
        if (backgroundColor == null) {
            Modifier.border(1.dp, PantopusColors.appBorder, shape)
        } else {
            Modifier.background(backgroundColor)
        }
    val modifier =
        Modifier
            .weight(1f)
            .heightIn(min = 44.dp)
            .clip(shape)
            .then(colorModifier)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(Spacing.s3)
            .testTag(testTag)

    Box(
        modifier = modifier,
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = if (backgroundColor == null) PantopusColors.appText else PantopusColors.appTextInverse,
        )
    }
}
