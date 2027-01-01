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
    /** The nearest of its places that sells the thing, which the distance and the hours are about; null for a business with one. */
    val location: ItemSearchPlaceDto? = null,
    /** As the answer for another shop beside something sold out gives it. */
    val town: String? = null,
)

/** `GET /api/businesses/:businessId/items/:itemId/elsewhere`: one thing like it at one other shop, or none. */
@JsonClass(generateAdapter = true)
data class ItemElsewhereResponse(
    val item: ItemSearchHitDto? = null,
)

/** One of a business's places, by name: "East, Washougal". */
@JsonClass(generateAdapter = true)
data class ItemSearchPlaceDto(
    val id: String? = null,
    val name: String? = null,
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
    /** The shop counted it by hand a while ago, and it may have run out since. */
    @Json(name = "stock_unsure") val stockUnsure: Boolean? = null,
    /** By the rule of the shop's own page; how many they are is never told. */
    @Json(name = "low_stock") val lowStock: Boolean? = null,
    /** Searched with a time or a day ("quiche by 5 pm", "bread on Saturday"): when it can be picked up, in words. */
    @Json(name = "ready_text") val readyText: String? = null,
    /** With it, until when it can be ordered for then: "Order before 3:45 PM on Saturday". */
    @Json(name = "order_by_text") val orderByText: String? = null,
    /** Asked for "gluten free" or "vegan": that it is the shop that says so. To be shown with it. */
    @Json(name = "says_so_text") val saysSoText: String? = null,
    val bookable: Boolean? = null,
    @Json(name = "can_ask_quote") val canAskQuote: Boolean? = null,
    val business: ItemSearchBusinessDto,
)

/** A shop of the business map near a search that found little: where to look, never what it has or what that costs. */
@JsonClass(generateAdapter = true)
data class NearbyShopDto(
    val id: String,
    val name: String = "",
    val category: String? = null,
    val lat: Double,
    val lng: Double,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    @Json(name = "open_now") val openNow: Boolean? = null,
    val website: String? = null,
    @Json(name = "phone_e164") val phone: String? = null,
    /** The day its listing was last renewed ("2025-08-19"). */
    @Json(name = "listed_on") val listedOn: String? = null,
)

/** `GET /api/businesses/items/search`. */
@JsonClass(generateAdapter = true)
data class ItemSearchResponse(
    val items: List<ItemSearchHitDto>? = null,
    val total: Int? = null,
    val page: Int? = null,
    @Json(name = "has_more") val hasMore: Boolean? = null,
    /** Fewer than three of all of them can still be had. */
    val few: Boolean? = null,
    /** Then, the words ask for a kind of business ("dentist"), which a list of businesses answers better. */
    @Json(name = "names_business") val namesBusiness: Boolean? = null,
    /** Asked for (`shops=1`) with few found; null while the business map is off. */
    val shops: List<NearbyShopDto>? = null,
    /** They were asked for and couldn't be read, which isn't the same as none. */
    @Json(name = "shops_unread") val shopsUnread: Boolean? = null,
)
