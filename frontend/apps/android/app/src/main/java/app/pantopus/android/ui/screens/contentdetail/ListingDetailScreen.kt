@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.deals.handover.CodeHere
import app.pantopus.android.ui.screens.deals.items.inDollars
import app.pantopus.android.ui.screens.deals.items.stands
import app.pantopus.android.ui.screens.inbox.items.SendInChat
import app.pantopus.android.ui.screens.insights.OwnInsights
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.trades.ListingTradesViewModel
import app.pantopus.android.ui.screens.trades.OFFER_MONEY
import app.pantopus.android.ui.screens.trades.OFFER_TRADE
import app.pantopus.android.ui.screens.trades.OfferHead
import app.pantopus.android.ui.screens.trades.TradeCardActions
import app.pantopus.android.ui.screens.trades.TradeForm
import app.pantopus.android.ui.screens.trades.TradeItemParts
import app.pantopus.android.ui.screens.trades.TradeQuestion
import app.pantopus.android.ui.screens.trades.TradeQuestionSheet
import app.pantopus.android.ui.screens.trades.TradeReviewSheet
import app.pantopus.android.ui.screens.trades.TradeRoutes
import app.pantopus.android.ui.screens.trades.cardTrade
import app.pantopus.android.ui.screens.trades.first
import app.pantopus.android.ui.screens.trades.isOpenForTrades
import app.pantopus.android.ui.screens.trades.name
import app.pantopus.android.ui.screens.trades.sellerFirstName
import app.pantopus.android.ui.screens.trades.target
import app.pantopus.android.ui.screens.trades.tradeDock
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

@Composable
@Suppress("LongParameterList")
fun ListingDetailScreen(
    onBack: () -> Unit = {},
    onOpenMessages: (app.pantopus.android.data.api.models.listings.ListingDto) -> Unit = {},
    /** The seller's own "Message": their Messages inbox (a chat with themselves isn't one). */
    onOpenInbox: (() -> Unit)? = null,
    onViewOffers: ((app.pantopus.android.data.api.models.listings.ListingDto) -> Unit)? = null,
    onEditListing: ((app.pantopus.android.data.api.models.listings.ListingDto) -> Unit)? = null,
    /** A sold listing's "Find similar": the host opens the marketplace. */
    onFindSimilar: (() -> Unit)? = null,
    /** Where what an item's facts add leads to; null in a preview. */
    items: ListingItemRoutes? = null,
    /** Where a trade leads to; null in a preview. */
    trades: TradeRoutes? = null,
    viewModel: ListingDetailViewModel = hiltViewModel(),
    tradesViewModel: ListingTradesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val saved by viewModel.saved.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var sheetVisible by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = viewModel.listingSnapshot()?.isOpenForTrades() == true)
    // One offer request at a time; a refused offer keeps the sheet open with the server's reason.
    var offerSending by remember { mutableStateOf(false) }
    var offerError by remember { mutableStateOf<String?>(null) }
    // The buyer's open offer ("Your offer $X"): shown with Withdraw, as on web.
    var myOfferSheetVisible by remember { mutableStateOf(false) }
    var confirmVisible by rememberSaveable { mutableStateOf(false) }
    var putBackVisible by rememberSaveable { mutableStateOf(false) }
    var reportVisible by remember { mutableStateOf(false) }
    var toastText by remember { mutableStateOf<String?>(null) }
    var toastKind by remember { mutableStateOf(ToastKind.Success) }

    val showCheckoutError: (String) -> Unit = { message ->
        toastKind = ToastKind.Error
        toastText = message
    }
    val showCheckoutPending: () -> Unit = {
        toastKind = ToastKind.Info
        toastText = "Payment submitted. Confirmation is still pending. Check status again."
    }
    val paymentSheet =
        rememberPaymentSheet { result ->
            viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result), showCheckoutError, showCheckoutPending)
        }
    val continueCheckout = {
        viewModel.continueCheckout(
            onReady = { params ->
                paymentSheet.presentWithPaymentIntent(
                    paymentIntentClientSecret = params.clientSecret.orEmpty(),
                    configuration =
                        StripePaymentSheets.paymentConfiguration(
                            context = context,
                            customerId = params.customer,
                            ephemeralKey = params.ephemeralKey,
                            publishableKey = params.publishableKey,
                        ),
                )
            },
            onError = showCheckoutError,
            onPending = showCheckoutPending,
        )
    }

    LaunchedEffect(Unit) { viewModel.load() }
    SaidByTheOffer(items) {
        toastKind = ToastKind.Success
        toastText = it
    }
    LaunchedEffect(toastText) {
        if (toastText != null) {
            // "Saved." has a button, so it stays long enough to reach it.
            val shown = if (toastText == SavedDoor.SAVED) SavedDoor.TOAST_MILLIS else 2_500L
            kotlinx.coroutines.delay(toastDurationMillis(toastText.orEmpty(), minimumMillis = shown))
            toastText = null
        }
    }

    val openMessages: () -> Unit = {
        if (viewModel.isOwnedByMe()) {
            onOpenInbox?.invoke()
        } else {
            viewModel.listingSnapshot()?.let { onOpenMessages(it) }
        }
    }

    // Owner-only overflow: "Edit listing" surfaces here so the dock can
    // stay clean ("Message" + "View offers").
    val overflowItems =
        viewModel.listingSnapshot()?.let { listing ->
            listOfNotNull(
                insightsItem(listing.id)?.takeIf { viewModel.isOwnedByMe() },
                ContentDetailOverflowItem(label = "Send in a chat", testTag = "listingDetail.sendInChat") {
                    SendInChat.open("listing", listing.id)
                }.takeIf { LaunchFeatures.marketplace },
                onEditListing?.takeIf { viewModel.isOwnedByMe() }?.let { edit ->
                    ContentDetailOverflowItem(label = "Edit listing", testTag = "listingDetailEditListing", onClick = { edit(listing) })
                },
                ContentDetailOverflowItem(label = "Report listing", testTag = "listingDetail.report") { reportVisible = true }
                    .takeIf { !viewModel.isOwnedByMe() },
            )
        }.orEmpty()

    val talks = listingTalkWay(viewModel, items, onSay = showCheckoutError)

    // The reader's trade about this item, if there is one, and what is being asked about it.
    val trading by tradesViewModel.ui.collectAsStateWithLifecycle()
    var tradeQuestion by remember { mutableStateOf<TradeQuestion?>(null) }
    var reviewedTrade by remember { mutableStateOf<TradeDto?>(null) }
    var offerWay by rememberSaveable { mutableStateOf(OFFER_MONEY) }
    var tradeOnlySheet by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { tradesViewModel.load(viewModel.listingId) }
    LaunchedEffect(trading.revision) { if (trading.revision > 0) viewModel.readAgain() }
    LaunchedEffect(trading.said) {
        trading.said?.let {
            toastKind = ToastKind.Info
            toastText = it
            tradesViewModel.saidShown()
        }
    }
    val tradeCard = cardTrade(trading.trades, viewModel.listingId)
    val tradeBar = tradeDock(tradeCard)
    val tradeSent: (String) -> Unit = { seller ->
        sheetVisible = false
        tradeOnlySheet = false
        toastKind = ToastKind.Success
        toastText = "Sent. Your trade offer is with $seller."
    }
    val listSomething = {
        sheetVisible = false
        tradeOnlySheet = false
        trades?.onListSomething?.invoke() ?: Unit
    }

    ContentDetailShell(
        state = state.suggestingTerms(talks?.list?.start).withDock(tradeBar),
        onQuietAction = { onListingQuietAction(viewModel, onViewOffers, onSuggest = { talks?.onSuggest?.invoke() }) },
        onBack = onBack,
        onPrimaryAction = {
            if (tradeBar != null && tradeCard != null) {
                trades?.onMessage?.invoke(tradeCard)
            } else {
                onListingPrimaryAction(
                    viewModel = viewModel,
                    items = items,
                    continueCheckout = continueCheckout,
                    askHaveIt = { confirmVisible = true },
                    askPutBack = { putBackVisible = true },
                    onMessage = openMessages,
                    onFindSimilar = onFindSimilar,
                    onViewOffers = onViewOffers,
                    showMyOffer = { myOfferSheetVisible = true },
                    showOfferSheet = {
                        offerError = null
                        sheetVisible = true
                    },
                )
            }
        },
        onSecondaryAction = {
            val asked = tradeCard?.takeIf { tradeBar?.secondary != null }
            if (asked != null) tradeQuestion = TradeQuestion.Swapped(asked) else openMessages()
        },
        onRetry = { viewModel.load() },
        onMessageCounterparty = openMessages,
        overflowItems = overflowItems,
        onGlassAction = { icon ->
            onListingGlassAction(icon, context, viewModel) { message, isError ->
                toastKind = if (isError) ToastKind.Error else ToastKind.Success
                toastText = message
            }
        },
        activeGlassActions = setOfNotNull(PantopusIcon.Bookmark.takeIf { saved }),
        notice = { ListingItemNotice(viewModel, items, talks?.list?.talks?.firstOrNull()) },
        afterHero = {
            viewModel.listingSnapshot()?.let { listing ->
                // With an offer of money out, or where the offer button leads elsewhere, a trade is offered from here.
                val elsewhere = viewModel.myOfferSnapshot() != null || listing.item != null
                val canOffer = listing.isOpenForTrades() && !viewModel.isOwnedByMe() && elsewhere
                TradeItemParts(
                    listing = listing,
                    card = tradeCard,
                    busyId = trading.busyId,
                    actions =
                        TradeCardActions(
                            onLook = { trades?.onLook?.invoke(listing.id, it.id) },
                            onTakeBack = { tradeQuestion = TradeQuestion.TakeBack(it) },
                            onCallOff = { tradeQuestion = TradeQuestion.CallOff(it) },
                            onConfirmSwapped = tradesViewModel::saySwapped,
                            onNotYet = tradesViewModel::sayNotYet,
                            onTakeBackSwapped = tradesViewModel::takeBackSwapped,
                            onOtherOffers = { onViewOffers?.invoke(listing) },
                            onReview = { reviewedTrade = it },
                        ),
                    onOfferTrade = { tradeOnlySheet = true }.takeIf { canOffer },
                )
            }
        },
        scrollFooter = { ListingItemParts(viewModel, items) },
    )

    tradeQuestion?.let { TradeQuestionSheet(it, tradesViewModel) { tradeQuestion = null } }
    reviewedTrade?.let { TradeReviewSheet(it, it.target.name, tradesViewModel) { reviewedTrade = null } }
    viewModel.listingSnapshot()?.takeIf { tradeOnlySheet }?.let { listing ->
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { tradeOnlySheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            TradeForm(
                listing = listing,
                viewModel = tradesViewModel,
                header = { OfferHead(listing, way = null, onWay = {}, onClose = { tradeOnlySheet = false }) },
                onSent = { tradeSent(listing.sellerFirstName()) },
                onListSomething = listSomething,
            )
        }
    }

    if (state is ContentDetailUiState.Error) CodeAtTheDoor(viewModel.listingId, items)

    if (sheetVisible) {
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { sheetVisible = false },
            sheetState = sheetState,
        ) {
            val isFree = viewModel.listingSnapshot()?.isFree == true
            val tradable = viewModel.listingSnapshot()?.takeIf { it.isOpenForTrades() && !viewModel.isOwnedByMe() }
            val head: (@Composable () -> Unit)? =
                tradable?.let { listing -> { OfferHead(listing, offerWay, { offerWay = it }, { sheetVisible = false }) } }
            if (tradable != null && offerWay == OFFER_TRADE) {
                TradeForm(
                    listing = tradable,
                    viewModel = tradesViewModel,
                    header = { head?.invoke() },
                    onSent = { tradeSent(tradable.sellerFirstName()) },
                    onListSomething = listSomething,
                )
            } else {
                OfferSheetContent(
                    head = head,
                    isFree = isFree,
                    askingPrice = viewModel.listingSnapshot()?.price,
                    sending = offerSending,
                    errorText = offerError,
                    onSubmit = { amount, message ->
                        if (!offerSending) {
                            offerSending = true
                            offerError = null
                            viewModel.makeOffer(amount, message, onFailure = { offerError = it }) { ok ->
                                offerSending = false
                                if (ok) {
                                    sheetVisible = false
                                    toastKind = ToastKind.Success
                                    toastText = if (isFree) "Interest sent" else "Offer sent"
                                }
                            }
                        }
                    },
                )
            }
        }
    }

    if (confirmVisible && state is ContentDetailUiState.Loaded) {
        HaveIt(
            viewModel,
            onPaid = {
                toastKind = ToastKind.Success
                toastText = it
            },
            onError = showCheckoutError,
            onClose = { confirmVisible = false },
        )
    }

    PutBackQuestion(
        viewModel,
        isAsked = putBackVisible,
        onDone = {
            toastKind = ToastKind.Success
            toastText = "It’s back on sale."
        },
        onError = showCheckoutError,
        onClose = { putBackVisible = false },
    )

    ListingReportSheet(
        listingId = viewModel.listingId.takeIf { reportVisible },
        onSaid = {
            toastKind = ToastKind.Success
            toastText = it
        },
        onClose = { reportVisible = false },
    )

    if (myOfferSheetVisible) {
        MyOfferSheet(
            viewModel = viewModel,
            onDismiss = { myOfferSheetVisible = false },
            onDone = { message ->
                myOfferSheetVisible = false
                toastKind = ToastKind.Success
                toastText = message
            },
        )
    }

    toastText?.let { text ->
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.BottomCenter,
        ) {
            Toast(
                text = text,
                appearance =
                    ToastAppearance(
                        background = listingToastColor(toastKind),
                        foreground = PantopusColors.appTextInverse,
                        textStyle = PantopusTextStyle.small,
                        sideMargin = 0.dp,
                    ),
                modifier =
                    Modifier
                        .padding(Spacing.s4)
                        .testTag("listing-detail-toast"),
                action = SavedDoor.toastAction(text, "items"),
            )
        }
    }
}

/** The page's bottom bar while a trade stands, in place of the item's own. */
private fun ContentDetailUiState.withDock(dock: ContentDetailDock?): ContentDetailUiState =
    if (dock != null && this is ContentDetailUiState.Loaded) ContentDetailUiState.Loaded(content.copy(dock = dock)) else this

/** "View insights" on the seller's own listing, while listings are on. */
private fun insightsItem(listingId: String): ContentDetailOverflowItem? =
    ContentDetailOverflowItem(label = "View insights", testTag = "listingDetailInsights") { OwnInsights.open("listing/$listingId") }
        .takeIf { LaunchFeatures.marketplace }

/** What the offer's form left to say once it closed. */
@Composable
private fun SaidByTheOffer(
    items: ListingItemRoutes?,
    onSay: (String) -> Unit,
) {
    val said = items?.said?.collectAsStateWithLifecycle()?.value
    LaunchedEffect(said) {
        if (said != null) {
            onSay(said)
            items.onSaid()
        }
    }
}

/**
 * Where the listing has its hours, the dock leads to an offer with a day and an hour, or to the buyer's own: not to a payment,
 * nor to the seller's list. False: it leads where it always did.
 */
private fun openedItemOffer(
    viewModel: ListingDetailViewModel,
    items: ListingItemRoutes?,
): Boolean {
    val listing = viewModel.listingSnapshot()
    if (items == null || listing?.item == null) return false
    val pays = viewModel.hasCheckoutAction() && !viewModel.mustLookAgain() && !viewModel.isKept()
    if (viewModel.isOwnedByMe() || viewModel.isSold() || pays) return false
    if (viewModel.newestOfferSnapshot()?.stands == true) items.onMyOffer(listing.id) else items.onOffer(listing.id)
    return true
}

/** The listing couldn't be read: whoever stands at the door without a connection still gets to their code. */
@Composable
private fun CodeAtTheDoor(
    listingId: String,
    items: ListingItemRoutes?,
) {
    if (items == null) return
    Box(modifier = Modifier.fillMaxSize().navigationBarsPadding().padding(Spacing.s5), contentAlignment = Alignment.BottomCenter) {
        CodeHere(listingId, { items.onMyOffer(listingId) })
    }
}

/** "Do you have it?", while the server asks: a yes goes for exactly what the question said. */
@Composable
private fun HaveIt(
    viewModel: ListingDetailViewModel,
    onPaid: (String) -> Unit,
    onError: (String) -> Unit,
    onClose: () -> Unit,
) {
    val confirm = viewModel.confirmSnapshot() ?: return
    // The server's own question before the held card is charged.
    CareQuestion(
        AICareConfirmDto(confirm.title, confirm.body, confirm.yes, confirm.no.ifBlank { "Not yet" }),
        onYes = {
            onClose()
            viewModel.confirmReceived(
                confirm,
                onPaid = { onPaid("Paid ${inDollars(confirm.totalCents)}. It’s yours.") },
                onError = onError,
            )
        },
        onNo = onClose,
    )
}

/** Before the seller's own listing goes back on sale. */
@Composable
private fun PutBackQuestion(
    viewModel: ListingDetailViewModel,
    isAsked: Boolean,
    onDone: () -> Unit,
    onError: (String) -> Unit,
    onClose: () -> Unit,
) {
    if (!isAsked) return
    CareQuestion(
        AICareConfirmDto(
            "Put it back on sale?",
            "Buyers can find it again and make offers. Offers that ended stay ended.",
            "Put it back",
            "Not now",
        ),
        onYes = {
            onClose()
            viewModel.putBackOnSale(onDone, onError)
        },
        onNo = onClose,
    )
}

/** The dock's text button: the offers of something that is off sale, or a buyer's "Suggest terms first". */
private fun onListingQuietAction(
    viewModel: ListingDetailViewModel,
    onViewOffers: ((app.pantopus.android.data.api.models.listings.ListingDto) -> Unit)?,
    onSuggest: () -> Unit,
) {
    val own = viewModel.listingSnapshot()?.takeIf { viewModel.canPutBack() }
    if (own != null) onViewOffers?.invoke(own) else onSuggest()
}

/**
 * The dock's primary button: checkout once an offer is accepted, "Find similar" on a sold listing, the seller's
 * offers, the buyer's open offer, or a new offer.
 */
@Suppress("LongParameterList")
private fun onListingPrimaryAction(
    viewModel: ListingDetailViewModel,
    items: ListingItemRoutes?,
    continueCheckout: () -> Unit,
    askHaveIt: () -> Unit,
    askPutBack: () -> Unit,
    onMessage: () -> Unit,
    onFindSimilar: (() -> Unit)?,
    onViewOffers: ((app.pantopus.android.data.api.models.listings.ListingDto) -> Unit)?,
    showMyOffer: () -> Unit,
    showOfferSheet: () -> Unit,
) {
    if (viewModel.takesOnlyMessages()) return onMessage()
    if (openedItemOffer(viewModel, items)) return
    val listing = viewModel.listingSnapshot()
    if (viewModel.canPutBack()) {
        askPutBack()
    } else if (viewModel.hasCheckoutAction() && viewModel.confirmSnapshot() != null) {
        askHaveIt()
    } else if (viewModel.hasCheckoutAction()) {
        continueCheckout()
    } else if (viewModel.isSold()) {
        // A sold listing's "Find similar" browses the marketplace; a sold listing takes no offers.
        onFindSimilar?.invoke()
    } else if (listing != null && viewModel.isOwnedByMe() && onViewOffers != null) {
        onViewOffers(listing)
    } else if (viewModel.myOfferSnapshot() != null) {
        showMyOffer()
    } else {
        showOfferSheet()
    }
}

/**
 * The buyer's open offer; one action at a time (accept a counter, or withdraw), and a refused one keeps the sheet open
 * with the server's reason.
 */
@Composable
private fun MyOfferSheet(
    viewModel: ListingDetailViewModel,
    onDismiss: () -> Unit,
    onDone: (String) -> Unit,
) {
    val offer = viewModel.myOfferSnapshot() ?: return
    val isFree = viewModel.listingSnapshot()?.isFree == true
    var withdrawing by remember { mutableStateOf(false) }
    var accepting by remember { mutableStateOf(false) }
    var actionError by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(),
    ) {
        MyOfferSheetContent(
            offer = offer,
            isFree = isFree,
            withdrawing = withdrawing,
            accepting = accepting,
            errorText = actionError,
            onAccept = {
                if (!withdrawing && !accepting) {
                    accepting = true
                    actionError = null
                    viewModel.acceptCounter(onFailure = { actionError = it }) { ok ->
                        accepting = false
                        if (ok) onDone("Counter-offer accepted")
                    }
                }
            },
            onWithdraw = {
                if (!withdrawing && !accepting) {
                    withdrawing = true
                    actionError = null
                    viewModel.withdrawOffer(onFailure = { actionError = it }) { ok ->
                        withdrawing = false
                        if (ok) onDone(if (isFree) "Interest withdrawn" else "Offer withdrawn")
                    }
                }
            },
        )
    }
}

/** The cover's chips: share sends the listing's web link (as the gig detail shares); the bookmark saves or unsaves it. */
private fun onListingGlassAction(
    icon: PantopusIcon,
    context: android.content.Context,
    viewModel: ListingDetailViewModel,
    onSaved: (words: String, isError: Boolean) -> Unit,
) {
    when (icon) {
        PantopusIcon.Share -> viewModel.listingSnapshot()?.let { shareListing(context, it) }
        PantopusIcon.Bookmark -> viewModel.toggleSave(onSaved)
        else -> Unit
    }
}

private fun shareListing(
    context: android.content.Context,
    listing: app.pantopus.android.data.api.models.listings.ListingDto,
) {
    val url = ListingDetailViewModel.shareUrl(listing.id)
    val intent =
        android.content.Intent(android.content.Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(
                android.content.Intent.EXTRA_TEXT,
                if (listing.title.isNullOrEmpty()) url else "${listing.title} — $url",
            )
        }
    context.startActivity(android.content.Intent.createChooser(intent, "Share listing"))
}

@Composable
private fun OfferSheetContent(
    /** In place of the title where a trade can be offered: the item, and "Money" or "A trade". */
    head: (@Composable () -> Unit)?,
    isFree: Boolean,
    askingPrice: Double?,
    sending: Boolean,
    errorText: String?,
    onSubmit: (Double?, String?) -> Unit,
) {
    // Starts at the asking price, as on web; a free listing sends interest without an amount.
    val initialAmount = askingPrice?.takeIf { it > 0 && !isFree }?.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }
    var amountField by remember { mutableStateOf(TextFieldValue(initialAmount.orEmpty())) }
    var messageField by remember { mutableStateOf(TextFieldValue("")) }
    Column(
        modifier = Modifier.fillMaxWidth().padding(Spacing.s5),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (head != null) {
            head()
        } else {
            Text(text = "Make an offer", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        }
        Text(
            text = "Send the seller your offer. Pickup details get worked out in chat.",
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
        )
        if (!isFree) {
            OutlinedTextField(
                value = amountField,
                onValueChange = { amountField = it },
                label = { Text("Offer amount") },
                singleLine = true,
                keyboardOptions =
                    androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        OutlinedTextField(
            value = messageField,
            onValueChange = { messageField = it },
            label = { Text("Message (optional)") },
            minLines = 2,
            maxLines = 4,
            modifier = Modifier.fillMaxWidth(),
        )
        errorText?.let {
            Text(
                text = it,
                style = PantopusTextStyle.small,
                color = PantopusColors.error,
                modifier = Modifier.testTag("listingDetail.offerError"),
            )
        }
        Spacer(modifier = Modifier.height(Spacing.s1))
        val amount = amountField.text.trim().replace(",", ".").toDoubleOrNull()
        val canSubmit = !sending && (isFree || (amount != null && amount > 0))
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(if (canSubmit) PantopusColors.primary600 else PantopusColors.appBorder)
                    .clickable(enabled = canSubmit) {
                        onSubmit(if (isFree) null else amount, messageField.text.trim().ifEmpty { null })
                    }
                    .heightIn(min = 48.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = if (sending) "Sending…" else "Send",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
        Spacer(modifier = Modifier.height(Spacing.s5))
    }
}

/**
 * The buyer's open offer, as web shows it: waiting for the seller (their amount and note), or the seller's counter with
 * Accept; and Withdraw.
 */
@Composable
private fun MyOfferSheetContent(
    offer: app.pantopus.android.data.api.models.listing_offers.ListingOfferDto,
    isFree: Boolean,
    withdrawing: Boolean,
    accepting: Boolean,
    errorText: String?,
    onAccept: () -> Unit,
    onWithdraw: () -> Unit,
) {
    val countered = offer.status == "countered"
    val amount = (if (countered) offer.counterAmount else offer.amount)?.takeIf { it > 0 }
    val note = if (countered) offer.counterMessage else offer.message
    val status =
        when {
            !countered -> "Waiting for the seller"
            amount != null -> "The seller countered with"
            else -> "The seller countered"
        }
    Column(
        modifier = Modifier.fillMaxWidth().padding(Spacing.s5).testTag("listingDetail.myOffer"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = "Your offer", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        Text(text = status, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        amount?.let {
            Text(
                text = ListingDetailViewModel.Projection.usd(it),
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
        }
        note?.takeIf { it.isNotBlank() }?.let {
            Text(
                text = "“$it”",
                fontSize = 13.sp,
                fontStyle = FontStyle.Italic,
                color = PantopusColors.appTextSecondary,
            )
        }
        errorText?.let {
            Text(
                text = it,
                style = PantopusTextStyle.small,
                color = PantopusColors.error,
                modifier = Modifier.testTag("listingDetail.withdrawError"),
            )
        }
        Spacer(modifier = Modifier.height(Spacing.s1))
        if (countered) {
            AcceptCounterButton(
                amount = amount,
                accepting = accepting,
                enabled = !accepting && !withdrawing,
                onAccept = onAccept,
            )
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .clickable(enabled = !withdrawing && !accepting) { onWithdraw() }
                    .heightIn(min = 48.dp)
                    .testTag("listingDetail.withdrawOffer"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text =
                    when {
                        withdrawing -> "Withdrawing…"
                        isFree -> "Withdraw interest"
                        else -> "Withdraw offer"
                    },
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
        }
        Spacer(modifier = Modifier.height(Spacing.s5))
    }
}

/** Accept the seller's counter, as web's "Accept": the listing is then held for this buyer. */
@Composable
private fun AcceptCounterButton(
    amount: Double?,
    accepting: Boolean,
    enabled: Boolean,
    onAccept: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary600)
                .clickable(enabled = enabled) { onAccept() }
                .heightIn(min = 48.dp)
                .testTag("listingDetail.acceptCounter"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text =
                when {
                    accepting -> "Accepting…"
                    amount != null -> "Accept ${ListingDetailViewModel.Projection.usd(amount)}"
                    else -> "Accept"
                },
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appTextInverse,
        )
    }
}

private fun listingToastColor(kind: ToastKind) =
    when (kind) {
        ToastKind.Error -> PantopusColors.error
        ToastKind.Info -> PantopusColors.info
        else -> PantopusColors.success
    }
