@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.trades.ListingTradesUi
import app.pantopus.android.ui.screens.trades.ListingTradesViewModel
import app.pantopus.android.ui.screens.trades.OFFER_MONEY
import app.pantopus.android.ui.screens.trades.OFFER_TRADE
import app.pantopus.android.ui.screens.trades.OfferHead
import app.pantopus.android.ui.screens.trades.TradeCardActions
import app.pantopus.android.ui.screens.trades.TradeCardPage
import app.pantopus.android.ui.screens.trades.TradeForm
import app.pantopus.android.ui.screens.trades.TradeItemParts
import app.pantopus.android.ui.screens.trades.TradeQuestion
import app.pantopus.android.ui.screens.trades.TradeQuestionSheet
import app.pantopus.android.ui.screens.trades.TradeReviewSheet
import app.pantopus.android.ui.screens.trades.TradeRoutes
import app.pantopus.android.ui.screens.trades.cardTrade
import app.pantopus.android.ui.screens.trades.isOpenForTrades
import app.pantopus.android.ui.screens.trades.name
import app.pantopus.android.ui.screens.trades.sellerFirstName
import app.pantopus.android.ui.screens.trades.target
import app.pantopus.android.ui.screens.trades.tradeDock

/*
 * What trades add to an item's page: the reader's trade about it, what is asked about it, the bar under a standing
 * trade, and "A trade" in the offer sheet. The drawings are in docs/product/trades.
 */

/** The trade parts of one item's page. */
@Suppress("LongParameterList")
internal class ListingTrade(
    private val item: ListingDetailViewModel,
    private val trades: ListingTradesViewModel,
    private val routes: TradeRoutes?,
    private val ui: ListingTradesUi,
    private val say: (String, ToastKind) -> Unit,
    private val closeOfferSheet: () -> Unit,
    private val onViewOffers: ((ListingDto) -> Unit)?,
    private val asked: MutableState<TradeQuestion?>,
    private val reviewed: MutableState<TradeDto?>,
    private val way: MutableState<String>,
    private val tradeOnly: MutableState<Boolean>,
    private val page: SaveableStateRegistry?,
) {
    private val card = cardTrade(ui.trades, item.listingId)
    private val bar = tradeDock(card)

    /** The page with this bar while a trade stands, in place of the item's own. */
    fun over(state: ContentDetailUiState): ContentDetailUiState {
        val dock = bar ?: return state
        return if (state is ContentDetailUiState.Loaded) ContentDetailUiState.Loaded(state.content.copy(dock = dock)) else state
    }

    /** The bar's main button: "Message Theo" while a trade stands, [otherwise] what it always did. */
    fun primary(otherwise: () -> Unit) {
        val trade = card?.takeIf { bar != null }
        if (trade == null) otherwise() else routes?.onMessage?.invoke(trade)
    }

    /** "We've swapped", which asks first; [otherwise] the item's own "Message". */
    fun secondary(otherwise: () -> Unit) {
        val trade = card?.takeIf { bar?.secondary != null }
        if (trade == null) otherwise() else asked.value = TradeQuestion.Swapped(trade)
    }

    /** "Make offer" opens on money, also after a look at "A trade" the last time. */
    fun startWithMoney() {
        way.value = OFFER_MONEY
    }

    /** Under the item's pills: what its seller would like, the reader's trade, and "Offer a trade" where needed. */
    @Composable
    fun AfterHero() {
        val listing = item.listingSnapshot() ?: return
        // With an offer of money out, or where the offer button leads elsewhere, a trade is offered from here.
        val elsewhere = item.myOfferSnapshot() != null || listing.item != null
        val canOffer = listing.isOpenForTrades() && !item.isOwnedByMe() && elsewhere
        TradeItemParts(
            listing = listing,
            card = card,
            busyId = ui.busyId,
            actions =
                TradeCardActions(
                    onLook = { routes?.onLook?.invoke(listing.id, it.id) },
                    onTakeBack = { asked.value = TradeQuestion.TakeBack(it) },
                    onCallOff = { asked.value = TradeQuestion.CallOff(it) },
                    onConfirmSwapped = trades::saySwapped,
                    onNotYet = trades::sayNotYet,
                    onTakeBackSwapped = trades::takeBackSwapped,
                    onOtherOffers = onViewOffers?.takeIf { item.isOwnedByMe() }?.let { open -> { open(listing) } },
                    onReview = { reviewed.value = it },
                    onOpenItem = { routes?.onOpenItem?.invoke(it) },
                    onPutBack = { asked.value = TradeQuestion.PutBack(it, listing.id, ::putBack) },
                ),
            page = TradeCardPage(listing.id, mineAndSold = item.isMineAndSold()),
            onOfferTrade = { tradeOnly.value = true }.takeIf { canOffer },
        )
    }

    /** The page's own item goes back on sale; a refusal is said in the server's words. */
    private fun putBack() =
        item.putBackOnSale(
            onDone = {
                say("It’s on sale again.", ToastKind.Success)
                trades.load(item.listingId)
            },
            onError = { say(it, ToastKind.Error) },
        )

    /** The offer sheet's content: [money] as it always was, with a trade beside it where one can be offered. */
    @Composable
    fun OfferSheet(
        onClose: () -> Unit,
        money: @Composable (head: (@Composable () -> Unit)?) -> Unit,
    ) {
        val listing = item.listingSnapshot()?.takeIf { it.isOpenForTrades() && !item.isOwnedByMe() }
        if (listing == null) {
            money(null)
            return
        }
        val head: @Composable () -> Unit = { OfferHead(listing, way.value, { way.value = it }, onClose) }
        KeptWithPage {
            // What is typed one way is still there after a look at the other.
            rememberSaveableStateHolder().SaveableStateProvider(way.value) {
                if (way.value == OFFER_TRADE) Form(listing, head) else money(head)
            }
        }
    }

    /**
     * A sheet is a window of its own, and what it saves is lost on a trip to another page. What is typed in it is kept
     * with this page instead, so it is there after "List something" and Back; a closed sheet forgets it.
     */
    @Composable
    private fun KeptWithPage(content: @Composable () -> Unit) =
        CompositionLocalProvider(LocalSaveableStateRegistry provides page, content = content)

    /** The questions, the review and the sheet of a trade on its own. */
    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    fun Sheets() {
        asked.value?.let { TradeQuestionSheet(it, trades) { asked.value = null } }
        reviewed.value?.let { TradeReviewSheet(it, it.target.name, trades) { reviewed.value = null } }
        val listing = item.listingSnapshot()?.takeIf { tradeOnly.value } ?: return
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { tradeOnly.value = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            KeptWithPage {
                Form(listing) { OfferHead(listing, way = null, onWay = {}, onClose = { tradeOnly.value = false }) }
            }
        }
    }

    @Composable
    private fun Form(
        listing: ListingDto,
        head: @Composable () -> Unit,
    ) {
        val close = {
            closeOfferSheet()
            tradeOnly.value = false
        }
        TradeForm(
            listing = listing,
            viewModel = trades,
            header = { head() },
            onSent = {
                close()
                say("Sent. Your trade offer is with ${listing.sellerFirstName()}.", ToastKind.Success)
            },
            // The sheet stays: Back from listing something comes to it, with what was typed.
            onListSomething = { routes?.onListSomething?.invoke() },
        )
    }
}

/** Reads the trades about the item, and reads the item again after each answer. */
@Composable
@Suppress("LongParameterList")
internal fun rememberListingTrade(
    item: ListingDetailViewModel,
    trades: ListingTradesViewModel,
    routes: TradeRoutes?,
    onViewOffers: ((ListingDto) -> Unit)?,
    closeOfferSheet: () -> Unit,
    say: (String, ToastKind) -> Unit,
): ListingTrade {
    val ui by trades.ui.collectAsStateWithLifecycle()
    val asked = remember { mutableStateOf<TradeQuestion?>(null) }
    val reviewed = remember { mutableStateOf<TradeDto?>(null) }
    val way = rememberSaveable { mutableStateOf(OFFER_MONEY) }
    val tradeOnly = rememberSaveable { mutableStateOf(false) }
    val page = LocalSaveableStateRegistry.current
    LaunchedEffect(Unit) { trades.load(item.listingId) }
    LaunchedEffect(ui.revision) { if (ui.revision > 0) item.readAgain() }
    LaunchedEffect(ui.said) {
        ui.said?.let {
            say(it, if (ui.refused) ToastKind.Error else ToastKind.Info)
            trades.saidShown()
        }
    }
    return ListingTrade(item, trades, routes, ui, say, closeOfferSheet, onViewOffers, asked, reviewed, way, tradeOnly, page)
}
