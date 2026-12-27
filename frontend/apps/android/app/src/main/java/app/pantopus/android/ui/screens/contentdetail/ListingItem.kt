@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.ItemTalkItemDto
import app.pantopus.android.data.api.models.deals.ItemTalkListDto
import app.pantopus.android.data.api.models.deals.ItemTalkStartDto
import app.pantopus.android.data.api.models.deals.OfferOutdatedDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.ui.screens.compose.listing.ListingComposeStep
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.handover.KeptHere
import app.pantopus.android.ui.screens.deals.items.ItemAskPart
import app.pantopus.android.ui.screens.deals.items.ItemFactsPart
import app.pantopus.android.ui.screens.deals.items.ItemHandoffPart
import app.pantopus.android.ui.screens.deals.items.ItemTalkLink
import app.pantopus.android.ui.screens.deals.items.ItemTalkWayHost
import app.pantopus.android.ui.screens.deals.items.ItemTalkWayViewModel
import app.pantopus.android.ui.screens.deals.items.SellCardHere
import app.pantopus.android.ui.screens.deals.items.SellRoutes
import app.pantopus.android.ui.screens.deals.items.WaitingQuestions
import app.pantopus.android.ui.screens.deals.items.isAccepted
import app.pantopus.android.ui.screens.deals.items.price
import app.pantopus.android.ui.screens.deals.items.stands
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.StateFlow
import java.time.Duration
import java.time.Instant

/*
 * What an item's facts, hours and offers add to its listing's page (docs/product/deal-agent/07-items-contract.md). All of it
 * hangs on the listing's `item`, which only a server with `deal_items` on sends: without it the page is what it was.
 */

/** The ways from a listing to what the deal agent adds to it. */
@Suppress("LongParameterList")
class ListingItemRoutes(
    /** The listing's form, on one of its steps. */
    val onEditAt: (listingId: String, step: ListingComposeStep) -> Unit,
    /** The form for an offer. */
    val onOffer: (listingId: String) -> Unit,
    /** The buyer's own offer. */
    val onMyOffer: (listingId: String) -> Unit,
    /** What people want to know, on the seller's own listing. */
    val onQuestion: (listingId: String, key: String) -> Unit,
    /** "Sell with Pantopus", and the page of what runs already. */
    val onSell: (listingId: String) -> Unit,
    val onDeal: (dealId: String) -> Unit,
    val onTalk: (listingId: String, talkId: String) -> Unit,
    /** An item that is kept for its buyer: the handover. */
    val onKept: (listingId: String, offerId: String) -> Unit,
    /** What the offer's form left to say once it closed: "Sent. Your $365 offer is with the seller." */
    val said: StateFlow<String?>,
    val onSaid: () -> Unit,
)

/** Over the listing: what waits for its seller, or how the buyer's own offer stands. */
@Composable
internal fun ListingItemNotice(
    viewModel: ListingDetailViewModel,
    /** Null in a preview. */
    routes: ListingItemRoutes?,
    /** The buyer's own discussion about it. */
    talk: ItemTalkItemDto?,
) {
    val listing = viewModel.listingSnapshot() ?: return
    val item = listing.item ?: return
    if (routes == null) return
    val mine = viewModel.newestOfferSnapshot()
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5).padding(top = Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (viewModel.isSold()) ListingReviewHere(listing.title)
        if (viewModel.isOwnedByMe()) {
            if (listing.status == "active") WaitingQuestions({ routes.onQuestion(listing.id, it) })
            KeptHere(listing.id, { routes.onKept(listing.id, it) }, viewModel::onSellersBadge)
            SellCardHere(SellRoutes(onSell = { routes.onSell(listing.id) }, onDeal = routes.onDeal))
        } else if (mine != null) {
            OwnOfferCard(mine, forSale = item.canOffer) { routes.onMyOffer(listing.id) }
        }
        talk?.let { ItemTalkLink(it, named = false) { routes.onTalk(listing.id, it.id) } }
    }
}

private val A_WEEK: Duration = Duration.ofDays(7)

/** How the buyer's offer stands: it changed under them, the seller said yes, or it is over. A waiting one is in the dock. */
@Composable
@Suppress("CyclomaticComplexMethod") // one way an offer can stand after the other
private fun OwnOfferCard(
    offer: ListingOfferDto,
    forSale: Boolean,
    onOpen: () -> Unit,
) {
    val outdated = offer.view?.outdated
    val price = offer.price
    val asked = offer.reservation?.now?.time?.open?.takeUnless { it.mine }
    // For two days the server says what became of it and of the hold on their card.
    val over = offer.reservation?.now?.takeIf { !offer.stands && offer.status != "completed" }
    when {
        outdated != null && offer.stands ->
            DealCard(
                "Look at your offer again",
                offer.correctedLine(outdated),
                Modifier.testTag("listingDetail.lookAgain"),
                tone = DealTone.Warn,
                onClick = onOpen,
            ) { DealBadge(offer.badge) }
        // What waits for their answer comes first: a notice about it opens here.
        offer.isAccepted && asked != null ->
            DealCard(asked.title, asked.hours, Modifier.testTag("listingDetail.newTime"), tone = DealTone.Info, onClick = onOpen) {
                DealBadge(offer.badge)
            }
        offer.isAccepted ->
            DealCard(
                price?.let { "You agreed on $it" } ?: "The seller said yes",
                "See the day, the hour and what comes next.",
                Modifier.testTag("listingDetail.agreed"),
                onClick = onOpen,
            ) { DealBadge(offer.badge) }
        offer.isStillOpen ->
            // Something is open still: the badge says what, and nothing here says that it is over.
            DealCard(
                price?.let { "You agreed on $it" } ?: "Your offer",
                offer.badge?.line,
                Modifier.testTag("listingDetail.open"),
                onClick = onOpen,
            ) { DealBadge(offer.badge) }
        over != null ->
            DealCard(over.title, over.line, Modifier.testTag("listingDetail.over"), onClick = onOpen) { DealBadge(offer.badge) }
        offer.isCanceled ->
            DealCard(CANCELED, null, Modifier.testTag("listingDetail.canceled"), onClick = onOpen.takeIf { offer.hasPage }) {
                DealBadge(offer.badge)
            }
        offer.status == "completed" ->
            DealCard(
                "It’s yours",
                WRONG.takeIf { offer.hasMore } ?: price?.let { "You agreed on $it. This sale is done." } ?: "This one is done.",
                Modifier.testTag("listingDetail.bought"),
                onClick = onOpen.takeIf { offer.hasPage },
            ) { DealBadge(offer.badge) }
        !offer.stands && offer.status != "withdrawn" && offer.isRecent -> EndedOfferCard(offer, forSale)
    }
}

/** It was marked done, and a problem, a dispute or money that goes back is open still. */
private val ListingOfferDto.isStillOpen: Boolean
    get() = status == "completed" && badge != null && badge?.key !in DONE && !isCanceled

/** For two days after it ended its page still says what became of the money, and takes a problem. */
private val ListingOfferDto.hasMore: Boolean get() = reservation?.now != null

/** Longer than that where Pantopus held their card by itself: the way to what they had allowed stays. */
private val ListingOfferDto.hasPage: Boolean get() = hasMore || receipt != null
private const val WRONG = "If something is wrong with it, say so here within two days."

/** What the badge of a sale says when nothing is open. */
private val DONE = setOf("completed", "paid")

/** Whoever called it off and why reads the same, and money that went back isn't a sale that is done. */
private const val CANCELED = "This was canceled."
private val ListingOfferDto.isCanceled: Boolean get() = badge?.key == "canceled" && isRecent

/** What became of an offer that is over. Who else there was is never said. */
@Composable
private fun EndedOfferCard(
    offer: ListingOfferDto,
    forSale: Boolean,
) {
    val which = offer.price?.let { "$it " }.orEmpty()
    val words =
        when {
            offer.status != "declined" -> "Your ${which}offer ran out."
            forSale -> "The seller passed on your ${which}offer."
            else -> "This isn’t for sale any more."
        }
    DealCard(words, "You can make a new one.".takeIf { forSale }, Modifier.testTag("listingDetail.offerEnded")) { DealBadge(offer.badge) }
}

private fun ListingOfferDto.correctedLine(outdated: OfferOutdatedDto): String =
    listOfNotNull(
        "The seller said yes${price?.let { " to $it" }.orEmpty()}.".takeIf { isAccepted },
        outdated.line,
        outdated.changes.joinToString(". ") { it.line }.ifEmpty { null }?.let { "$it." },
    ).joinToString(" ")

private val ListingOfferDto.isRecent: Boolean
    get() = gigInstant(updatedAt)?.let { Duration.between(it, Instant.now()) < A_WEEK } == true

/** Under the listing's own details. */
@Composable
internal fun ListingItemParts(
    viewModel: ListingDetailViewModel,
    /** Null in a preview. */
    routes: ListingItemRoutes?,
) {
    val listing = viewModel.listingSnapshot() ?: return
    val item = listing.item ?: return
    if (routes == null) return
    val own = viewModel.isOwnedByMe()
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5).padding(top = 22.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        ItemFactsPart(item, own) { routes.onEditAt(listing.id, ListingComposeStep.ConditionDescription) }
        if (!own) ItemAskPart(item)
        ItemHandoffPart(item, own, listing.listingType == WANTED) { routes.onEditAt(listing.id, ListingComposeStep.Price) }
    }
}

/** A buyer's way into a discussion about the item, or the one there is. */
internal class ListingTalkWay(
    val list: ItemTalkListDto?,
    val onSuggest: () -> Unit,
)

/** Null for the seller, and where the listing hasn't its facts: then nothing is asked for. */
@Composable
internal fun listingTalkWay(
    viewModel: ListingDetailViewModel,
    items: ListingItemRoutes?,
    onSay: (String) -> Unit,
): ListingTalkWay? {
    val listing = viewModel.listingSnapshot()
    if (items == null || listing?.item == null || viewModel.isOwnedByMe()) return null
    val ways = hiltViewModel<ItemTalkWayViewModel>()
    val list by ways.list.collectAsStateWithLifecycle()
    ItemTalkWayHost(ways, onTalk = { id -> items.onTalk(listing.id, id) }, onSay = onSay)
    return ListingTalkWay(list, ways::suggest)
}

/** "Suggest terms first", under "Make offer" (29A): a buyer's way into a discussion, while none is there. */
internal fun ContentDetailUiState.suggestingTerms(start: ItemTalkStartDto?): ContentDetailUiState {
    if (this !is ContentDetailUiState.Loaded || start == null || content.dock.quiet != null) return this
    return copy(content = content.copy(dock = content.dock.copy(quiet = ContentDetailDockButton(start.label), note = start.line)))
}

private const val WANTED = "wanted_request"
