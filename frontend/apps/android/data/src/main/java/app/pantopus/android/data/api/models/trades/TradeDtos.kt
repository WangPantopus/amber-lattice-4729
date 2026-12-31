@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.trades

import app.pantopus.android.data.api.models.listing_offers.ListingOfferUserDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Trading one thing for another. The contract is docs/product/trades/api.md.
 */

/** One item on either side of a trade. An item that was deleted has only its id and `available = false`. */
@JsonClass(generateAdapter = true)
data class TradeListingDto(
    val id: String,
    val title: String? = null,
    val price: Double? = null,
    @Json(name = "is_free") val isFree: Boolean? = null,
    val condition: String? = null,
    @Json(name = "media_url") val mediaUrl: String? = null,
    val status: String? = null,
    /** On sale now. */
    val available: Boolean = false,
    /** Marked sold in the step that ended this trade, and not in a later sale; a server from before says nothing. */
    @Json(name = "sold_with_trade") val soldWithTrade: Boolean? = null,
)

/** Who said "We've swapped" so far; null before a yes to the trade. */
@JsonClass(generateAdapter = true)
data class TradeSwapDto(
    @Json(name = "said_by_me") val saidByMe: Boolean = false,
    @Json(name = "said_by_them") val saidByThem: Boolean = false,
    @Json(name = "said_at") val saidAt: String? = null,
    /** When the trade ends as swapped if the other one doesn't answer: 7 days after [saidAt]. */
    @Json(name = "ends_at") val endsAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class TradeDto(
    val id: String,
    /** proposed, accepted, declined, completed, cancelled. */
    val status: String,
    /** Only with cancelled: taken_back, no_answer, called_off. */
    val ended: String? = null,
    /** Only with completed: confirmed (both said so) or no_answer (only one did, for 7 days; no reviews). */
    val finished: String? = null,
    /** "owner" (the trade is for my item) or "proposer". "You give" and "You get" follow from it. */
    val side: String,
    @Json(name = "other_person") val otherPerson: ListingOfferUserDto? = null,
    @Json(name = "target_listing") val targetListing: TradeListingDto? = null,
    @Json(name = "offered_listings") val offeredListings: List<TradeListingDto> = emptyList(),
    /** Dollars the proposer adds, 0 for none. No money moves through Pantopus. */
    @Json(name = "cash_supplement") val cashSupplement: Double = 0.0,
    val message: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "responded_at") val respondedAt: String? = null,
    @Json(name = "completed_at") val completedAt: String? = null,
    val swap: TradeSwapDto? = null,
    @Json(name = "reviewed_by_me") val reviewedByMe: Boolean = false,
    /** What this person may ask for now. A button shows only when its word is here. */
    val can: List<String> = emptyList(),
    /** Why it can't be finished, once a "We've swapped" was refused: the server says it only then. */
    @Transient val overLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class TradesResponse(
    val trades: List<TradeDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class TradeResponse(
    val trade: TradeDto,
)

@JsonClass(generateAdapter = true)
data class CreateTradeBody(
    val offeredListingIds: List<String>,
    val message: String? = null,
    val cashSupplement: Double? = null,
)

/** `action`: accept or decline. */
@JsonClass(generateAdapter = true)
data class TradeRespondBody(
    val action: String,
)

/** `answer`: yes, not_yet or take_back. */
@JsonClass(generateAdapter = true)
data class TradeSwappedBody(
    val answer: String,
)
