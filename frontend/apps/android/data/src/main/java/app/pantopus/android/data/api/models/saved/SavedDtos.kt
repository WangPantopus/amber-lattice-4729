@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.saved

import app.pantopus.android.data.api.models.listings.ItemSearchFiltersDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** One category with something in it: "Posts", 3. */
@JsonClass(generateAdapter = true)
data class SavedCategoryDto(
    val key: String,
    val label: String,
    val count: Int,
)

/**
 * One saved thing, whatever it is (`backend/services/saved/savedList.js`). One that is gone, or that this person can't
 * open any more, is not [available]: its title says so and nothing else of it is sent. A [kind] this app doesn't know
 * still lists, and opens nothing.
 */
@JsonClass(generateAdapter = true)
data class SavedItemDto(
    val key: String,
    val kind: String,
    val id: String,
    val category: String,
    @Json(name = "saved_at") val savedAt: String,
    /** What it is, in a word: "Task", "Field card". */
    val label: String = "",
    val available: Boolean = true,
    /** Sold, cancelled, ended or used. */
    val over: Boolean = false,
    /** A business the person follows: taking it off stops that. */
    val following: Boolean = false,
    val title: String,
    val subtitle: String? = null,
    /** "Sold", "Cancelled", "Ended". */
    val status: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    /** False for a household's coupon, which nobody takes off for the others. */
    val removable: Boolean = true,
    /** A coupon's delivery, for its page; or the business that an offer without one, or a product or service, opens. */
    @Json(name = "delivery_id") val deliveryId: String? = null,
    @Json(name = "business_id") val businessId: String? = null,
    /** A saved search's words, and for one for items its filters and distance. */
    val query: String? = null,
    val filters: ItemSearchFiltersDto? = null,
    /** A saved place's point. */
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** `GET /api/saved`: a page, newest save first. */
@JsonClass(generateAdapter = true)
data class SavedPageDto(
    val items: List<SavedItemDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
    /** Everything saved, whichever category was asked for. */
    val total: Int = 0,
    val categories: List<SavedCategoryDto> = emptyList(),
)

/** `DELETE /api/saved/:kind/:id`. [undo] puts it back where it was, for ten minutes. */
@JsonClass(generateAdapter = true)
data class SavedRemovedDto(
    val removed: Boolean = false,
    val undo: String? = null,
)

@JsonClass(generateAdapter = true)
data class SavedUndoBody(
    val undo: String,
)

/** `POST /api/saved/undo`. */
@JsonClass(generateAdapter = true)
data class SavedRestoredDto(
    val restored: Boolean = false,
)

/** `GET /api/saved/products`: which of one business's products and services the person saved. */
@JsonClass(generateAdapter = true)
data class SavedProductIdsDto(
    val ids: List<String> = emptyList(),
)

/** `PUT /api/saved/plan/:id`, and `PUT /api/saved/product/:id`. */
@JsonClass(generateAdapter = true)
data class SavedPlanDto(
    val saved: Boolean = false,
)
