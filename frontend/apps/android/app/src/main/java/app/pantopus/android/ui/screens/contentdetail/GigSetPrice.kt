@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.contentdetail

import app.pantopus.android.data.api.models.gigs.GigChangeOrderDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.models.offers.BidDto
import app.pantopus.android.ui.screens.gigs.asksForBids
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.theme.PantopusIcon
import java.util.Locale

/*
 * What a task's page says when the price is the poster's (docs/product/gigs-set-prices): a set price, Need now, and one
 * new price when the job is bigger than described. Words only; the server decides everything else.
 */

/** A helper's own offer still waiting for the poster, or being paid for. */
internal val BidDto.isWaiting: Boolean
    get() = status?.lowercase(Locale.US) in setOf("pending", "countered", "pending_payment")

/** "You said yes to $40" or "You suggested $55". */
internal fun offerLine(offer: BidDto): String {
    val amount = gigMoney(offer.bidAmount ?: 0.0)
    return if (offer.isSuggestedPrice == true) "You suggested $amount" else "You said yes to $amount"
}

/**
 * A helper's dock on an open set price: one tap says yes, and a quiet button under it suggests another price, which is
 * allowed once ([priceSuggested]). While an offer waits the dock says which one; the panel above it has the rest.
 */
internal fun setPriceDock(
    gig: GigDto,
    offer: BidDto?,
    priceSuggested: Boolean,
): ContentDetailDock {
    val message = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send)
    if (offer != null && offer.isWaiting) {
        return ContentDetailDock(message, ContentDetailDockButton(offerLine(offer), PantopusIcon.Check, enabled = false))
    }
    return ContentDetailDock(
        secondary = message,
        primary = ContentDetailDockButton("I'll do it for ${gigMoney(gig.price ?: 0.0)}"),
        quiet = ContentDetailDockButton("Suggest a different price").takeUnless { priceSuggested },
    )
}

/** While this helper is reserved, or the poster pays for their bid: it is the payment that is waited for, and nothing is to be sent. */
internal fun payingDock(): ContentDetailDock =
    ContentDetailDock(
        secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
        primary = ContentDetailDockButton(label = "Waiting for payment", enabled = false),
    )

/** After accepting a Need now task: whether the money is there yet, so nobody sets off for nothing. */
internal fun needNowLine(
    price: Double?,
    held: Boolean,
): String =
    when {
        price == null || price <= 0.0 -> "It's yours."
        held -> "It's yours. ${gigMoney(price)} is held for you."
        else -> "It's yours, but don't set off yet: the payment isn't held. We've asked them to fix it."
    }

/** "Bigger than described?": where the one new price a helper can ask for stands, for whoever is looking. */
sealed interface GigNewPrice {
    /** The helper has not asked yet. */
    data object CanAsk : GigNewPrice

    /** The helper asked and waits; so does Start. */
    data class Waiting(val orderId: String, val total: Double) : GigNewPrice

    /** The poster is keeping the agreed price. */
    data class Kept(val price: Double) : GigNewPrice

    /** What the poster is asked. [releasing]: they agreed, and the first amount is still being let go. */
    data class Asked(
        val orderId: String,
        val name: String,
        val price: Double,
        val total: Double,
        val why: String?,
        val releasing: Boolean,
        /** A visit two people agreed on in private: there is nothing to agree to. A yes that has begun runs to its end. */
        val keepsPrice: Boolean,
    ) : GigNewPrice
}

/** Reads it off the task's change orders (newest first): a new price is one that adds to the price, before the start. */
internal fun gigNewPrice(
    gig: GigDto,
    orders: List<GigChangeOrderDto>,
    viewerId: String?,
): GigNewPrice? {
    val price = gig.price ?: 0.0
    val beforeStart = gig.status?.lowercase(Locale.US) == "assigned" && gig.startedAt.isNullOrEmpty()
    val mayChange = gig.hasPostedPrice && price > 0.0 && beforeStart
    if (!mayChange || viewerId == null) return null
    val asks = orders.filter { (it.amountChange ?: 0.0) > 0.0 && it.requestedBy == gig.acceptedBy }
    return when (viewerId) {
        gig.acceptedBy -> helperNewPrice(price, asks.filter { it.requestedBy == viewerId }, gig)
        gig.userId -> posterNewPrice(price, asks, gig)
        else -> null
    }
}

private fun helperNewPrice(
    price: Double,
    asks: List<GigChangeOrderDto>,
    gig: GigDto,
): GigNewPrice? {
    val waiting = asks.firstOrNull { it.isPending }
    return when {
        waiting != null -> GigNewPrice.Waiting(waiting.id, price + (waiting.amountChange ?: 0.0))
        // A visit two people agreed on in private keeps its price: the server refuses the ask, so it isn't offered.
        asks.isEmpty() -> GigNewPrice.CanAsk.takeIf { gig.privateVisit != true }
        asks.first().let { it.status == "rejected" && it.isSince(gig.acceptedAt) } -> GigNewPrice.Kept(price)
        else -> null
    }
}

private fun posterNewPrice(
    price: Double,
    asks: List<GigChangeOrderDto>,
    gig: GigDto,
): GigNewPrice? {
    val agreed = asks.firstOrNull { it.status == "approved" && it.isSince(gig.acceptedAt) }
    val ask = asks.firstOrNull { it.isPending } ?: agreed ?: return null
    return GigNewPrice.Asked(
        orderId = ask.id,
        name = ask.requester?.resolvedDisplayName() ?: "Your helper",
        price = price,
        total = price + (ask.amountChange ?: 0.0),
        why = ask.description?.takeIf { it.isNotBlank() },
        releasing = !ask.isPending,
        keepsPrice = ask.isPending && gig.privateVisit == true,
    )
}

/** Asked in this assignment, not in one before it. */
private fun GigChangeOrderDto.isSince(acceptedAt: String?): Boolean {
    val asked = gigInstant(createdAt) ?: return false
    val accepted = gigInstant(acceptedAt) ?: return false
    return asked.isAfter(accepted)
}

/** The words of the task page that depend on how its price works; the older bidding keeps its own. */
internal object GigPriceCopy {
    fun answerLabel(gig: GigDto): String =
        when (gig.priceStyle) {
            GigPriceStyle.SET_PRICE -> "I'll do it for ${gigMoney(gig.price ?: 0.0)}"
            GigPriceStyle.QUOTES -> "Send a ${offerWord(gig.priceStyle, category = gig.category)}"
            else -> "Place bid"
        }

    fun acceptLabel(gig: GigDto): String = gig.price?.takeIf { it > 0.0 }?.let { "Accept for ${gigMoney(it)}" } ?: "Accept this task"

    /** Beside the price. Nothing on a price the poster set: the "mode" tile already says how it works. */
    fun priceCaption(gig: GigDto): String? = if (gig.hasPostedPrice) null else "budget"

    /** The "mode" tile. */
    fun mode(gig: GigDto): String? =
        when (gig.priceStyle) {
            GigPriceStyle.SET_PRICE -> "Set price"
            GigPriceStyle.NEED_NOW -> "Need now"
            GigPriceStyle.QUOTES -> if (asksForBids(gig.priceStyle, gig.category)) "Bids" else "Quotes"
            else -> gig.engagementMode?.takeIf { it.isNotEmpty() }?.replace('_', ' ')?.replaceFirstChar { it.uppercase() }
        }

    /** Title and line of the callout on a task nobody has answered yet. */
    fun beFirst(gig: GigDto): Pair<String, String> =
        when (gig.priceStyle) {
            GigPriceStyle.SET_PRICE -> "Be the first to say yes" to "Review the task and say yes to the price if you can help."
            GigPriceStyle.NEED_NOW -> "Needed now" to "The first person with a verified home who accepts gets it."
            GigPriceStyle.QUOTES ->
                offerWord(gig.priceStyle, category = gig.category).let { word ->
                    "Be the first to send a $word" to "Review the task and send a $word if you can help."
                }
            else -> "Be the first to bid" to "Review the task and send an offer if you can help."
        }
}
