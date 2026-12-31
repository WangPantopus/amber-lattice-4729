@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.listings

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.gigs.GigCreator
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** Privacy-safe coarse location surfaced on listings map responses. */
@JsonClass(generateAdapter = true)
data class ListingApproxLocation(
    val latitude: Double? = null,
    val longitude: Double? = null,
    val label: String? = null,
)

/**
 * One row from the marketplace endpoints. Mirrors `normalizeListingRow`
 * in `backend/services/marketplace/marketplaceService.js:82`.
 *
 * T6.3f / P14 — added `viewCount`, `activeOfferCount`, `soldAt`,
 * `archivedAt` so the My listings chip-meta line can render views /
 * offers / status without an extra request. The fields default to
 * `null` for backwards compat with browse / nearby / detail call sites
 * that don't need them.
 */
@JsonClass(generateAdapter = true)
data class ListingDto(
    val id: String,
    @Json(name = "user_id") val userId: String? = null,
    val title: String? = null,
    val description: String? = null,
    val price: Double? = null,
    @Json(name = "is_free") val isFree: Boolean? = null,
    val category: String? = null,
    val condition: String? = null,
    val status: String? = null,
    @Json(name = "media_urls") val mediaUrls: List<String>? = null,
    @Json(name = "first_image") val firstImage: String? = null,
    val layer: String? = null,
    @Json(name = "listing_type") val listingType: String? = null,
    /** Somebody looks for it, and what they would pay at most. The map's answer has the first alone. */
    @Json(name = "is_wanted") val isWanted: Boolean? = null,
    @Json(name = "budget_max") val budgetMax: Double? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "location_name") val locationName: String? = null,
    /** What others get of its point: `neighborhood_only` and `none` nothing, the others at most one near it. */
    @Json(name = "location_precision") val locationPrecision: String? = null,
    @Json(name = "distance_meters") val distanceMeters: Double? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "userHasSaved") val userHasSaved: Boolean? = null,
    @Json(name = "approx_location") val approxLocation: ListingApproxLocation? = null,
    @Json(name = "view_count") val viewCount: Int? = null,
    @Json(name = "active_offer_count") val activeOfferCount: Int? = null,
    @Json(name = "sold_at") val soldAt: String? = null,
    @Json(name = "archived_at") val archivedAt: String? = null,
    /** The seller, as the identity serializer shapes it (`GET /api/listings/:id`); null on list rows. */
    val creator: GigCreator? = null,
    /** Food & Baked Goods: what its seller has to give. `bestByDate` is a calendar day ([ListingBestByDay]). */
    val ingredients: List<String>? = null,
    @Json(name = "best_by_date") val bestByDate: String? = null,
    /** Whether people may offer one of their things for it, and what the seller would like. */
    @Json(name = "open_to_trades") val openToTrades: Boolean? = null,
    @Json(name = "trade_preferences") val tradePreferences: String? = null,
    /** What its seller confirmed and when it changes hands, from a server with `deal_items` on; null on list rows. */
    val item: ItemBlockDto? = null,
)

/**
 * Envelope from `GET /api/listings/me` — the current user's own
 * listings, optionally filtered by `status`. Route:
 * `backend/routes/listings.js:1058`.
 */
@JsonClass(generateAdapter = true)
data class MyListingsResponse(
    val listings: List<ListingDto>,
    val pagination: ListingsPagination? = null,
)

/** Pagination cursor returned by `/browse` and `/nearby`. */
@JsonClass(generateAdapter = true)
data class ListingsPagination(
    val limit: Int? = null,
    val offset: Int? = null,
    val hasMore: Boolean? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/** Envelope from `/api/listings/browse`. */
@JsonClass(generateAdapter = true)
data class ListingsBrowseResponse(
    val listings: List<ListingDto>,
    val pagination: ListingsPagination? = null,
    @Json(name = "nearest_activity_center") val nearestActivityCenter: NearestActivityCenter? = null,
)

/** Envelope from `/api/listings/nearby`. */
@JsonClass(generateAdapter = true)
data class ListingsNearbyResponse(
    val listings: List<ListingDto>,
    val pagination: ListingsPagination? = null,
)

/** Envelope from `/api/listings/in-bounds`. */
@JsonClass(generateAdapter = true)
data class ListingsInBoundsResponse(
    val listings: List<ListingDto>,
    @Json(name = "nearest_activity_center") val nearestActivityCenter: NearestActivityCenter? = null,
)

/** Backend recenter hint for empty viewports. */
@JsonClass(generateAdapter = true)
data class NearestActivityCenter(
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** Envelope from `/api/listings/categories`. */
@JsonClass(generateAdapter = true)
data class ListingsCategoriesResponse(
    val categories: List<String>,
    val conditions: List<String>,
)

/** Body of `PATCH /api/listings/:id/status`. */
@JsonClass(generateAdapter = true)
data class ListingStatusRequest(
    val status: String,
)

/** Its answer. What is true is read from the listing itself. */
@JsonClass(generateAdapter = true)
data class ListingStatusResponse(
    val message: String? = null,
)

/** Save / unsave envelope from `POST /api/listings/:id/save`. */
@JsonClass(generateAdapter = true)
data class ListingSaveResponse(
    val message: String? = null,
    val saved: Boolean? = null,
)

/** Envelope from `GET /api/listings/:id`. */
@JsonClass(generateAdapter = true)
data class ListingDetailResponse(
    val listing: ListingDto,
)

/**
 * Body for `POST /api/listings`. Mirrors the destructure at
 * `backend/routes/listings.js:430`. The wizard sends the commonly-used
 * subset; backend defaults take care of the rest (visibility scope,
 * radius, expirations, geocode provenance, …).
 */
@JsonClass(generateAdapter = true)
data class CreateListingRequest(
    val title: String,
    val description: String? = null,
    val price: Double? = null,
    val isFree: Boolean,
    val category: String,
    val condition: String? = null,
    val mediaUrls: List<String> = emptyList(),
    val layer: String,
    val listingType: String,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val locationName: String? = null,
    val locationAddress: String? = null,
    /** `neighborhood_only` with a point: a search nearby finds it, and nobody is given the point. */
    val locationPrecision: String? = null,
    val meetupPreference: String? = null,
    val deliveryAvailable: Boolean = false,
    val isWanted: Boolean = false,
    /** What they would pay at most for something wanted; left out, there is no budget. */
    val budgetMax: Double? = null,
    /** An offer of food needs both; the server refuses it without them. */
    val ingredients: List<String>? = null,
    val bestByDate: String? = null,
    /** What was confirmed about it, and how it changes hands (`deal_items`). Left out, nothing is said. */
    val item: RawJson? = null,
    val handoff: RawJson? = null,
    /** What was chosen, from a form that also has private matches. This address refuses `private` and posts nothing then. */
    val audience: String? = null,
    /** Left out, trades are off. An empty wish is none. */
    val openToTrades: Boolean? = null,
    val tradePreferences: String? = null,
)

/** Envelope from `POST /api/listings` (status 201). */
@JsonClass(generateAdapter = true)
data class CreateListingResponse(
    val message: String? = null,
    val listing: ListingDto,
)

/**
 * Body for `PATCH /api/listings/:id`. Owner-only update. Mirrors the
 * fields the Snap & Sell wizard collects so the same form can drive
 * create + edit. All fields are nullable — Moshi omits `null` from the
 * encoded JSON, matching the backend Joi schema's `min(1)` requirement
 * that at least one updatable field be present.
 */
@JsonClass(generateAdapter = true)
data class UpdateListingRequest(
    val title: String? = null,
    val description: String? = null,
    val price: Double? = null,
    val isFree: Boolean? = null,
    val category: String? = null,
    val condition: String? = null,
    val mediaUrls: List<String>? = null,
    val layer: String? = null,
    val listingType: String? = null,
    val locationName: String? = null,
    /** Only when the person changed the place; `null` in it takes the older point away. */
    val latitude: RawJson? = null,
    val longitude: RawJson? = null,
    val locationPrecision: String? = null,
    val meetupPreference: String? = null,
    val deliveryAvailable: Boolean? = null,
    val isWanted: Boolean? = null,
    /** For something wanted, in place of a price: 0 takes it away. */
    val budgetMax: Double? = null,
    val ingredients: List<String>? = null,
    val bestByDate: String? = null,
    /** Only together with another category; otherwise they are saved on their own (`PUT …/item`). */
    val item: RawJson? = null,
    val handoff: RawJson? = null,
    /** `public` while private matches are on: this address never makes one of a listing. */
    val audience: String? = null,
    /** Left out, nothing changes; an empty wish takes it away. */
    val openToTrades: Boolean? = null,
    val tradePreferences: String? = null,
)

/** Envelope from `PATCH /api/listings/:id`. */
@JsonClass(generateAdapter = true)
data class UpdateListingResponse(
    val message: String? = null,
    val listing: ListingDto,
)

/**
 * Envelope from `POST /api/upload/listing-media/:listingId` — hosted
 * URLs for the photos just attached. Route `backend/routes/upload.js:1049`.
 */
@JsonClass(generateAdapter = true)
data class ListingMediaUploadResponse(
    val message: String? = null,
    @Json(name = "media_urls") val mediaUrls: List<String> = emptyList(),
    @Json(name = "media_types") val mediaTypes: List<String>? = null,
)

/** `POST /api/listings/:id/report` body. Details cap at 1000 characters. */
@JsonClass(generateAdapter = true)
data class ReportListingBody(
    val reason: String,
    val details: String? = null,
)

/** What a report answers; `alreadyReported`: this person's first one is still open. */
@JsonClass(generateAdapter = true)
data class ReportListingResponse(
    val message: String? = null,
    @Json(name = "already_reported") val alreadyReported: Boolean? = null,
)

/** `POST /api/listings/:id/message` body. */
@JsonClass(generateAdapter = true)
data class MessageListingBody(
    val message: String? = null,
    val offerAmount: Double? = null,
)

/** `POST /api/listings/:id/message` envelope. */
@JsonClass(generateAdapter = true)
data class MessageListingResponse(
    val message: String? = null,
    @Json(name = "listing_message") val listingMessage: ListingMessageDto? = null,
)

/** One listing-message row. */
@JsonClass(generateAdapter = true)
data class ListingMessageDto(
    val id: String,
    @Json(name = "listing_id") val listingId: String? = null,
    @Json(name = "buyer_id") val buyerId: String? = null,
    @Json(name = "seller_id") val sellerId: String? = null,
    @Json(name = "offer_amount") val offerAmount: Double? = null,
    @Json(name = "message") val messageText: String? = null,
    val status: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
)
