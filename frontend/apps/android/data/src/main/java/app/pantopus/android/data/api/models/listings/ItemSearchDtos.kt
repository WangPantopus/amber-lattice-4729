@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.listings

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** What a saved search for items is narrowed by; only what is set. */
@JsonClass(generateAdapter = true)
data class ItemSearchFiltersDto(
    val category: String? = null,
    val layer: String? = null,
    @Json(name = "is_free") val isFree: Boolean? = null,
    @Json(name = "is_wanted") val isWanted: Boolean? = null,
    @Json(name = "min_price") val minPrice: Double? = null,
    @Json(name = "max_price") val maxPrice: Double? = null,
    /** How far it looks. Only on a row of Saved, which opens the search. */
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    /** "Watch for this": what shops sell too, for 30 days. */
    val shops: Boolean? = null,
)

/** One saved search for items (`backend/services/marketplace/savedSearchService.js`). */
@JsonClass(generateAdapter = true)
data class SavedItemSearchDto(
    val id: String,
    val query: String? = null,
    val filters: ItemSearchFiltersDto = ItemSearchFiltersDto(),
    @Json(name = "notify_new_matches") val notify: Boolean? = null,
    /** The point it was saved around, and how far from it to look. */
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    /** When a shop watch ends; its owner may have chosen more than 30 days. */
    @Json(name = "ends_at") val endsAt: String? = null,
)

/** `GET /api/marketplace/saved-searches`. */
@JsonClass(generateAdapter = true)
data class SavedItemSearchesResponse(
    val searches: List<SavedItemSearchDto> = emptyList(),
)

/** `POST /api/marketplace/saved-searches`. */
@JsonClass(generateAdapter = true)
data class SaveItemSearchBody(
    val query: String,
    val filters: ItemSearchFiltersDto,
    /** Only a shop watch may leave its point out: it is around the person's home then. */
    val latitude: Double?,
    val longitude: Double?,
    @Json(name = "radius_miles") val radiusMiles: Double,
    val notify: Boolean,
)

/** [updated]: the same words and filters were saved before, and that search has this distance and these alerts now. */
@JsonClass(generateAdapter = true)
data class SaveItemSearchResponse(
    val search: SavedItemSearchDto,
    val updated: Boolean = false,
)

/** `DELETE /api/marketplace/saved-searches/:id`. */
@JsonClass(generateAdapter = true)
data class DeleteItemSearchResponse(
    val deleted: Boolean = false,
)
