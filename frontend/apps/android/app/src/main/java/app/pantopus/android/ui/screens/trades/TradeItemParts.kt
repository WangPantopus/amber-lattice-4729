@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.contentdetail.ContentDetailDock
import app.pantopus.android.ui.screens.contentdetail.ContentDetailDockButton
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSheetContent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/*
 * What an item's page adds for trades (docs/product/trades): what its seller would like, the reader's trade, and the
 * bottom bar while a trade stands.
 */

private const val ON_SALE = "active"

/** Which side of the offer sheet is shown. */
internal const val OFFER_MONEY = "money"
internal const val OFFER_TRADE = "trade"

/** Where a trade leads from an item's page; null in a preview. */
class TradeRoutes(
    /** The owner's "Look at it": the trade on a screen of its own. */
    val onLook: (listingId: String, tradeId: String) -> Unit,
    /** A chat with the other person of the trade, about the item the trade is for. */
    val onMessage: (TradeDto) -> Unit,
    val onListSomething: () -> Unit,
    val onOpenItem: (listingId: String) -> Unit,
)

/** The top of the offer sheet where a trade can be offered: Close, the item, and "Money" or "A trade". */
@Composable
internal fun OfferHead(
    listing: ListingDto,
    /** Null where only a trade can be offered from here. */
    way: String?,
    onWay: (String) -> Unit,
    onClose: () -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        CareTextAction("Close", onClose, Modifier.align(Alignment.CenterStart).testTag("offer.close"))
        Text(
            "Make an offer",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
    }
    TradeItemHead(listing)
    way?.let { DealSegments(listOf(OFFER_MONEY to "Money", OFFER_TRADE to "A trade"), it, onWay, tag = "trade.way") }
}

/** People may offer one of their things for it now. */
internal fun ListingDto.isOpenForTrades(): Boolean = openToTrades == true && isWanted != true && status == ON_SALE

/** The bar under a standing trade: a message, and "We've swapped" until someone has said it. */
internal fun tradeDock(trade: TradeDto?): ContentDetailDock? {
    if (trade == null || trade.status != TradeStatus.ACCEPTED) return null
    // Their account may be gone: then nobody is left to write to.
    val message =
        ContentDetailDockButton(
            label = if (trade.otherPerson == null) "Message" else "Message ${trade.first}",
            icon = PantopusIcon.Send,
            enabled = trade.otherPerson != null,
        )
    val asked = trade.swap?.let { it.saidByThem && !it.saidByMe } == true
    return if (trade.swap?.saidByMe != true && !asked && trade.may("say_swapped")) {
        ContentDetailDock(
            primary = message,
            secondary = ContentDetailDockButton(label = "We’ve swapped"),
            primaryFirst = true,
        )
    } else {
        // Where the card above asks the question, the message is not the thing to press.
        ContentDetailDock(primary = message.copy(outlined = asked))
    }
}

@Composable
@Suppress("LongParameterList")
internal fun TradeItemParts(
    listing: ListingDto,
    card: TradeDto?,
    busyId: String?,
    actions: TradeCardActions,
    page: TradeCardPage,
    /** Shown while an offer of money is out: the offer button shows that one, so a trade is offered from here. */
    onOfferTrade: (() -> Unit)?,
) {
    val wish = listing.tradePreferences?.takeIf { card == null && listing.isOpenForTrades() && it.isNotBlank() }
    if (wish == null && card == null && onOfferTrade == null) return
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5, vertical = Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        wish?.let { WouldLike(listing.sellerFirstName().replaceFirstChar { c -> c.uppercase() }, it) }
        card?.let { TradeCard(it, busy = busyId == it.id, actions = actions, page = page) }
        onOfferTrade?.let {
            CareButton("Offer a trade", it, Modifier.fillMaxWidth().testTag("trade.offer"), kind = CareButtonKind.Outlined)
        }
    }
}

/** The review of the other person, as after a sale. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TradeReviewSheet(
    trade: TradeDto,
    listingTitle: String,
    viewModel: ListingTradesViewModel,
    onClose: () -> Unit,
) {
    val target = viewModel.reviewTarget(trade, listingTitle) ?: return
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        TransactionReviewSheetContent(target = target, onSubmit = { viewModel.review(target, it) }, onClose = onClose)
    }
}
