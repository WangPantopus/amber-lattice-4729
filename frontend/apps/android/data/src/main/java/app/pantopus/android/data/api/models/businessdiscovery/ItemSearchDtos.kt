package app.pantopus.android.data.api.models.businessdiscovery

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave D: finding the thing itself (`backend/routes/businessItemSearch.js`), not only the business that sells it.

/** One thing a business sells that fits a search, under the business's own row. */
@JsonClass(generateAdapter = true)
data class MatchedItemDto(
    val id: String,
    val name: String = "",
    val kind: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    @Json(name = "is_orderable") val isOrderable: Boolean? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    val bookable: Boolean? = null,
)

/** Whose item it is. No address comes with it, only how far. */
@JsonClass(generateAdapter = true)
data class ItemSearchBusinessDto(
    val id: String,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    val verified: Boolean? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "ordering_enabled") val orderingEnabled: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class ItemSearchHitDto(
    val id: String,
    val name: String = "",
    val description: String? = null,
    val kind: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    @Json(name = "is_orderable") val isOrderable: Boolean? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    val bookable: Boolean? = null,
    @Json(name = "can_ask_quote") val canAskQuote: Boolean? = null,
    val business: ItemSearchBusinessDto,
)

/** `GET /api/businesses/items/search`. */
@JsonClass(generateAdapter = true)
data class ItemSearchResponse(
    val items: List<ItemSearchHitDto>? = null,
    val total: Int? = null,
    val page: Int? = null,
    @Json(name = "has_more") val hasMore: Boolean? = null,
)
