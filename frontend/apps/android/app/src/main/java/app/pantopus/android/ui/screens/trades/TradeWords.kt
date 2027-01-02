@file:Suppress("PackageNaming", "MatchingDeclarationName", "TooManyFunctions")

package app.pantopus.android.ui.screens.trades

import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.data.api.models.trades.TradeListingDto
import app.pantopus.android.ui.screens.listing_offers.ListingOffersViewModel
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * The words of a trade, read from the person who is looking (docs/product/trades). The web keeps the same rules.
 */

internal object TradeStatus {
    const val PROPOSED = "proposed"
    const val ACCEPTED = "accepted"
    const val DECLINED = "declined"
    const val COMPLETED = "completed"
    const val CANCELLED = "cancelled"
}

internal const val OWNER = "owner"
internal const val PROPOSER = "proposer"
private const val KEPT = "pending_pickup"

/** The two reasons a kept trade can only be called off, as the card says them. */
internal const val NOT_KEPT_LINE = "Something in it isn’t kept for you two any more. You can call the trade off."
internal const val BLOCKED_LINE = "This action isn’t available for this listing. You can still call the trade off."
private const val SOLD = "sold"

internal val TradeDto.target: TradeListingDto get() = targetListing ?: TradeListingDto(id = "")

internal val TradeDto.name: String
    get() = otherPerson?.let(ListingOffersViewModel::displayName) ?: "The other person"

/** "Mara", not "Mara L.": what a sentence calls them. */
internal val TradeDto.first: String
    get() = otherPerson?.let { ListingOffersViewModel.displayName(it).substringBefore(' ') } ?: "The other person"

internal val TradeListingDto.name: String get() = title ?: "An item that was deleted"

private val OWN_ARTICLE = listOf("the ", "a ", "an ")

/** "the Walnut floor lamp", as a sentence names it: a title that starts with its own article keeps it. */
internal val TradeListingDto.theName: String
    get() = if (OWN_ARTICLE.any { name.startsWith(it, ignoreCase = true) }) name else "the $name"

internal fun String.capitalFirst(): String = replaceFirstChar { it.uppercase() }

internal fun tradeMoney(dollars: Double): String = ListingOffersViewModel.formatPrice(dollars)

internal fun listed(words: List<String>): String =
    if (words.size < 2) words.firstOrNull().orEmpty() else words.dropLast(1).joinToString(", ") + " and " + words.last()

internal fun TradeDto.iGive(): List<TradeListingDto> = if (side == OWNER) listOf(target) else offeredListings

internal fun TradeDto.iGet(): List<TradeListingDto> = if (side == OWNER) offeredListings else listOf(target)

internal fun TradeDto.everything(): List<TradeListingDto> = listOf(target) + offeredListings

/** What the proposer gives: the items in the order they were offered, then the money. */
internal fun TradeDto.offeredWords(): String =
    listed(offeredListings.map { it.name } + listOfNotNull(cashSupplement.takeIf { it > 0 }?.let(::tradeMoney)))

internal fun TradeListingDto.priceLine(): String =
    when {
        title == null -> "Not available any more"
        status == "sold" || status == "traded" -> "Marked sold"
        isFree == true -> "Free"
        (price ?: 0.0) > 0 -> "Asking ${tradeMoney(price ?: 0.0)}"
        else -> ""
    }

internal fun TradeDto.may(word: String): Boolean = word in can

/** Everything in an accepted trade is off sale and kept for it. */
internal fun TradeDto.isKept(): Boolean = everything().all { it.status == KEPT }

/** This item was marked sold by this very trade, and not in a sale after it. */
internal fun TradeListingDto.isSoldWithTrade(): Boolean = status == SOLD && soldWithTrade != false

internal fun TradeDto.isSoldMeanwhile(): Boolean = side == PROPOSER && target.isSoldWithTrade()

private val DAY = DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US)

internal fun TradeDto.endedAlone(): Boolean = finished == "no_answer"

internal fun tradeDay(iso: String?): String =
    iso?.let { runCatching { OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()).format(DAY) }.getOrNull() }.orEmpty()

/**
 * The one to show of the trades about an item (newest first, as the server sends them), as on the website: the agreed one,
 * the one the item was sold in, an offer waiting for this person's answer, their own waiting offer, the newest if it has
 * something to say, else one that still waits for their review.
 */
internal fun cardTrade(
    trades: List<TradeDto>,
    listingId: String,
): TradeDto? {
    fun waiting(side: String) =
        trades.firstOrNull { it.status == TradeStatus.PROPOSED && it.side == side && (side == PROPOSER || it.target.id == listingId) }

    fun soldIn(trade: TradeDto) =
        trade.status == TradeStatus.COMPLETED && trade.everything().any { it.id == listingId && it.isSoldWithTrade() }

    return trades.firstOrNull { it.status == TradeStatus.ACCEPTED }
        ?: trades.firstOrNull(::soldIn)
        ?: waiting(OWNER)
        ?: waiting(PROPOSER)
        ?: trades.firstOrNull()?.takeIf { it.status == TradeStatus.COMPLETED || it.isStillToHear() }
        ?: trades.firstOrNull { it.may("review") }
}

private fun TradeDto.isStillToHear(): Boolean {
    val saidToProposer = side == PROPOSER && (status == TradeStatus.DECLINED || (status == TradeStatus.CANCELLED && ended == "no_answer"))
    return saidToProposer || (status == TradeStatus.CANCELLED && ended == "called_off")
}
