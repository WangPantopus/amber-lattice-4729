@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.listing_offers

import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.data.api.models.deals.HandoverReasonDto
import app.pantopus.android.data.api.models.deals.HeldItemDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.models.deals.OfferOutdatedDto
import app.pantopus.android.data.api.models.deals.OfferTermsSeenDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET /api/listings/:listingId/offers` envelope — route
 * `backend/routes/listingOffers.js:78`.
 *
 * The handler enriches each offer with `buyer` + `seller` user cards
 * (`first_name, last_name, username, profile_picture_url`).
 */
@JsonClass(generateAdapter = true)
data class ListingOffersResponse(
    val offers: List<ListingOfferDto> = emptyList(),
)

/**
 * Envelope returned by every listing-offer mutation
 * (accept / decline / counter / withdraw / complete). The route wraps
 * the updated row in `{ offer: {...} }`.
 */
@JsonClass(generateAdapter = true)
data class ListingOfferResponseEnvelope(
    val offer: ListingOfferDto,
)

/** One offer on a listing. */
@JsonClass(generateAdapter = true)
data class ListingOfferDto(
    val id: String,
    @Json(name = "listing_id") val listingId: String? = null,
    @Json(name = "buyer_id") val buyerId: String? = null,
    @Json(name = "seller_id") val sellerId: String? = null,
    val amount: Double? = null,
    val message: String? = null,
    val status: String? = null,
    @Json(name = "counter_amount") val counterAmount: Double? = null,
    @Json(name = "counter_message") val counterMessage: String? = null,
    @Json(name = "parent_offer_id") val parentOfferId: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "responded_at") val respondedAt: String? = null,
    @Json(name = "completed_at") val completedAt: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    val buyer: ListingOfferUserDto? = null,
    val seller: ListingOfferUserDto? = null,
    val checkout: ListingCheckoutSummaryDto? = null,
    /** How the offer reads and what a yes to it is about, from a server that knows (`deal_items`). */
    val view: ListingOfferViewDto? = null,
    val badge: DealBadgeDto? = null,
    /** An accepted one holds the item until then. */
    @Json(name = "accepted_until") val acceptedUntil: String? = null,
    /** What both read while it is kept, and where the handover stands (`deal_reserve`). */
    val reservation: HeldItemDto? = null,
)

@JsonClass(generateAdapter = true)
data class ListingOfferViewDto(
    /** Goes back with a yes: it counts for the offer that was read, and no other. */
    @Json(name = "terms_key") val termsKey: String? = null,
    @Json(name = "total_cents") val totalCents: Int = 0,
    /** Null: it only names a price. */
    val terms: OfferTermsSeenDto? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val outdated: OfferOutdatedDto? = null,
) {
    override fun toString(): String = "ListingOfferView"
}

/** Body for `POST /api/listings/:listingId/offers/:offerId/accept`. */
@JsonClass(generateAdapter = true)
data class AcceptListingOfferBody(
    @Json(name = "terms_key") val termsKey: String? = null,
    @Json(name = "over_limit") val overLimit: Boolean? = null,
)

/**
 * Inlined buyer / seller user card on each offer. The server names each person by their Local Profile, as the listing
 * names its seller (`displayName`, `avatarUrl`); older servers sent the account columns.
 */
@JsonClass(generateAdapter = true)
data class ListingOfferUserDto(
    val id: String,
    val displayName: String? = null,
    val avatarUrl: String? = null,
    @Json(name = "first_name") val firstName: String? = null,
    @Json(name = "last_name") val lastName: String? = null,
    val username: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
)

/** Body for `POST /api/listings/:listingId/offers` (`createOfferSchema`: amount ≥ 0 or null, message ≤ 500). */
@JsonClass(generateAdapter = true)
data class CreateListingOfferBody(
    val amount: Double? = null,
    val message: String? = null,
)

/** Body for `POST /api/listings/:listingId/offers/:offerId/counter`. */
@JsonClass(generateAdapter = true)
data class CounterListingOfferBody(
    @Json(name = "counterAmount") val counterAmount: Double,
    @Json(name = "counterMessage") val counterMessage: String? = null,
)

/** Buyer-only display state. The intent endpoint remains the payment authority. */
@JsonClass(generateAdapter = true)
data class ListingCheckoutSummaryDto(
    val state: String = "unavailable",
    @Json(name = "can_continue") val canContinue: Boolean = false,
    @Json(name = "payment_status") val paymentStatus: String? = null,
    /** While the buyer's card is held: what they are asked, and what their yes counts for. */
    val confirm: ListingConfirmDto? = null,
)

/**
 * "Do you have it?" (docs/product/deal-agent/07-items-contract.md, section 5.1). Only the buyer's own yes charges the card that
 * is held for them, for this offer, this total and these terms.
 */
@JsonClass(generateAdapter = true)
data class ListingConfirmDto(
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "terms_key") val termsKey: String? = null,
    val title: String = "",
    val body: String? = null,
    /** "I have it. Pay $230" */
    val yes: String = "",
    val no: String = "",
    /** From when it can be pressed; an older server says neither, and then it can. */
    @Json(name = "opens_at") val opensAt: String? = null,
    val enabled: Boolean = true,
    /** What they look at first. The ticks stay on the phone. */
    val checks: List<HandoverReasonDto> = emptyList(),
)

/**
 * Body for `POST /api/listings/:listingId/offers/:offerId/complete`. From a buyer whose card is held: exactly what was read.
 * From the seller, [paidAnotherWay] lets such a hold go; without it the buyer is asked to confirm.
 */
@JsonClass(generateAdapter = true)
data class CompleteListingOfferBody(
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "terms_key") val termsKey: String? = null,
    @Json(name = "paid_another_way") val paidAnotherWay: Boolean? = null,
)
