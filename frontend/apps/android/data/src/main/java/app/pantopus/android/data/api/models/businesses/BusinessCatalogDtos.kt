@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.businesses

import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Wire models for owner-side catalog management — categories + items +
 * reorder. The read-only [BusinessCatalogItemDto] in `BusinessDtos.kt` is
 * the *public* projection (name / price / featured) used by the Services
 * tab; the owner catalog manager also needs the editable columns
 * (`status`, `sort_order`, `category_id`, `duration_minutes`), so it
 * decodes the same rows through [BusinessCatalogManagedItemDto].
 *
 * Routes (all under `backend/routes/businesses.js`):
 *  - categories  GET 2247 · POST 2215 · PATCH 2277 · DELETE 2308
 *  - items       GET 2386 · POST 2339 · PATCH 2425 · DELETE 2469
 *  - reorder     POST 2504
 *
 * iOS twin: `Core/Networking/Models/Businesses/BusinessCatalogDTOs.swift`.
 */

/** One `BusinessCatalogCategory` row. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogCategoryDto(
    val id: String,
    val name: String,
    val description: String? = null,
    val slug: String? = null,
    @Json(name = "sort_order") val sortOrder: Int? = null,
    @Json(name = "is_active") val isActive: Boolean? = null,
)

/** `GET …/catalog/categories` envelope. Route `backend/routes/businesses.js:2247`. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogCategoriesResponse(
    val categories: List<BusinessCatalogCategoryDto> = emptyList(),
)

/** `POST` / `PATCH` category envelope. Routes `…:2215` + `…:2277`. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogCategoryResponse(
    val category: BusinessCatalogCategoryDto? = null,
)

/**
 * Body for category create / rename. `createCategorySchema`
 * (`backend/routes/businesses.js:226`) takes snake_case `name` /
 * `description` / `slug` / `sort_order`.
 *
 * The PATCH route has no Joi schema — it spreads `req.body` straight into
 * the update — so nulls MUST be omitted here (Moshi's default), otherwise
 * a rename would wipe the description.
 */
@JsonClass(generateAdapter = true)
data class BusinessCatalogCategoryRequest(
    val name: String? = null,
    val description: String? = null,
    @Json(name = "sort_order") val sortOrder: Int? = null,
    /** A create's client key: one per intended category, reused on a retry so a lost reply can't add it twice. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** Nested `category:category_id (id, name, slug)` join on the item list. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemCategoryRefDto(
    val id: String? = null,
    val name: String? = null,
    val slug: String? = null,
)

/** A count for each size (or flavor, or color) of an item counted one by one (`docs/product/stock-by-size/api.md`). */
@JsonClass(generateAdapter = true)
data class CatalogOptionCountsDto(
    @Json(name = "group_id") val groupId: String,
    /** The shop's own word: "Size", "Flavor". */
    @Json(name = "group_name") val groupName: String = "",
    val total: Int = 0,
    val options: List<CatalogSizeDto> = emptyList(),
    /** An older version of Pantopus wrote another total beside the sizes: each one is counted again. */
    val doubtful: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CatalogSizeDto(
    @Json(name = "option_id") val optionId: String,
    val name: String = "",
    val left: Int = 0,
    /** None is left, or the shop marked it. */
    @Json(name = "sold_out") val soldOut: Boolean = false,
)

/** One size's count as it is sent. [seen]: the number it showed; [left] equal to it means "not touched". */
@JsonClass(generateAdapter = true)
data class CatalogSizeCountRequest(
    @Json(name = "option_id") val optionId: String,
    val left: Int,
    val seen: Int? = null,
)

/** `PATCH …/catalog/items/:itemId` with only the counts by size. */
@JsonClass(generateAdapter = true)
data class CatalogItemCountsRequest(
    @Json(name = "option_counts") val optionCounts: CatalogSizeCountsRequest,
)

@JsonClass(generateAdapter = true)
data class CatalogSizeCountsRequest(
    @Json(name = "group_id") val groupId: String,
    val counts: List<CatalogSizeCountRequest>,
)

/** What the item's form says of the sizes (`option_counts`). */
sealed interface CatalogSizesToSend {
    /** As they are: nothing about them changed. */
    data object Unchanged : CatalogSizesToSend

    /** Back to one count for the item. */
    data object Ended : CatalogSizesToSend

    data class Counted(
        val groupId: String,
        val counts: List<CatalogSizeCountRequest>,
    ) : CatalogSizesToSend
}

/** The owner-editable projection of a `BusinessCatalogItem` row. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogManagedItemDto(
    val id: String,
    val name: String,
    val description: String? = null,
    val kind: String? = null,
    val status: String? = null,
    val currency: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_max_cents") val priceMaxCents: Int? = null,
    @Json(name = "price_unit") val priceUnit: String? = null,
    @Json(name = "duration_minutes") val durationMinutes: Int? = null,
    @Json(name = "is_featured") val isFeatured: Boolean? = null,
    @Json(name = "tax_deductible") val taxDeductible: Boolean? = null,
    @Json(name = "suggested_amounts") val suggestedAmounts: List<Int>? = null,
    @Json(name = "sort_order") val sortOrder: Int? = null,
    @Json(name = "category_id") val categoryId: String? = null,
    val category: BusinessCatalogItemCategoryRefDto? = null,
    /** Whether customers can book it online; only while public scheduling is on (Wave C). */
    val booking: BusinessCatalogItemBookingDto? = null,
    /** Wave D: it can be ordered for pickup, and whether there is any now; null from an older server. */
    @Json(name = "is_orderable") val isOrderable: Boolean? = null,
    /** How it can be had: `pickup`, `local_delivery`, `shipping`. */
    @Json(name = "fulfillment_modes") val fulfillmentModes: List<String>? = null,
    /** What one of it costs to ship besides the shop's fee; null for nothing of its own. */
    @Json(name = "big_item_cents") val bigItemCents: Int? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    @Json(name = "track_inventory") val trackInventory: Boolean? = null,
    @Json(name = "stock_quantity") val stockQuantity: Int? = null,
    /** Only when each size is counted. */
    @Json(name = "option_counts") val optionCounts: CatalogOptionCountsDto? = null,
    /** `square`, `shopify` or `stripe_products` when a POS keeps this item in step. */
    @Json(name = "external_provider") val externalProvider: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    @Json(name = "image_file_id") val imageFileId: String? = null,
    /** How long it takes to make, and what a customer picks with it (Wave D). */
    @Json(name = "prep_minutes") val prepMinutes: Int? = null,
    val modifiers: List<CatalogModifierGroupDto>? = null,
    /** Where it is sold; empty is every location. */
    @Json(name = "available_at_location_ids") val soldAt: List<String>? = null,
    val details: BusinessCatalogItemDetailsDto? = null,
    /** Its batch, open or over; null for an item that has none. */
    val batch: ItemBatchDto? = null,
    /** Its count is too old to go by; null while it isn't, and from an older server. */
    @Json(name = "old_count") val oldCount: OldCountDto? = null,
    /** Counted by hand, and nobody has said when. */
    @Json(name = "count_undated") val countUndated: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class OldCountDto(
    /** The business can say itself that it is still right; a register's count is the register's. */
    @Json(name = "by_hand") val byHand: Boolean? = null,
)

/** What an import kept beside the item. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemDetailsDto(
    /** Its sizes or colors couldn't be imported. */
    @Json(name = "choices_left_out") val choicesLeftOut: Boolean? = null,
    /** When somebody typed its count, or said that it is still right. */
    @Json(name = "counted_at") val countedAt: String? = null,
)

/** `POST …/catalog/items/bulk` body for showing, hiding, archiving or putting back: all of them or none. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogStatusRequest(
    @Json(name = "item_ids") val itemIds: List<String>,
    val status: String,
)

/** `POST …/catalog/items/bulk` answer: how many items changed. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogBulkResponse(
    val updated: Int = 0,
)

/** `POST /api/upload/catalog-item-media/:businessId` answer: both go on the item when it is saved. */
@JsonClass(generateAdapter = true)
data class CatalogItemPhotoDto(
    val url: String,
    @Json(name = "file_id") val fileId: String? = null,
)

/** An item's online booking, as the catalog list tells it. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemBookingDto(
    val on: Boolean = false,
)

/** `GET …/catalog/items` decoded with the owner-editable row shape. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogManagedItemsResponse(
    val items: List<BusinessCatalogManagedItemDto> = emptyList(),
)

/** `POST` / `PATCH` item envelope. Routes `…:2339` + `…:2425`. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemEnvelope(
    val item: BusinessCatalogManagedItemDto? = null,
)

/**
 * Body for item create / update — mirrors `createCatalogItemSchema`
 * (`backend/routes/businesses.js:233`).
 *
 * The catalog editor is a *full-form* editor: every key it owns is always
 * sent, and a cleared field is sent as an explicit JSON `null` (which the
 * schema allows) so clearing a price / duration / category actually
 * sticks. Moshi drops nulls by default, so
 * [BusinessCatalogItemRequestJsonAdapter] serialises this type with
 * `serializeNulls` on. iOS encodes the identical shape.
 */
data class BusinessCatalogItemRequest(
    val name: String,
    val description: String?,
    val kind: String,
    val status: String,
    val priceCents: Int?,
    val priceMaxCents: Int?,
    val priceUnit: String?,
    val durationMinutes: Int?,
    val isFeatured: Boolean,
    val categoryId: String?,
    /** A create's client key (written only when set): one per intended item, reused on a retry. Updates leave it null. */
    val clientRequestId: String? = null,
    /** Wave D: it can be ordered for pickup. Null sends nothing, as to an older server. */
    val isOrderable: Boolean? = null,
    /** How many are left, sent only while [sendsStock]; null then stops counting them. */
    val stockQuantity: Int? = null,
    val sendsStock: Boolean = false,
    /** The count the editor opened with, written beside a changed one; null where nobody counted. */
    val seenQuantity: Int? = null,
    /** Its photo, sent only while [sendsPhoto]; null then takes it off. */
    val imageUrl: String? = null,
    val imageFileId: String? = null,
    val sendsPhoto: Boolean = false,
    /** How long it takes and its options, sent only while [sendsMaking]. */
    val prepMinutes: Int? = null,
    val modifiers: List<CatalogModifierGroupDto> = emptyList(),
    val sendsMaking: Boolean = false,
    /** Where it is sold, empty being every location; null leaves it as it is. */
    val soldAt: List<String>? = null,
    /** A count for each size. */
    val sizes: CatalogSizesToSend = CatalogSizesToSend.Unchanged,
)

/** One `{ id, sort_order }` pair in the reorder body. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogReorderEntry(
    val id: String,
    @Json(name = "sort_order") val sortOrder: Int,
)

/**
 * `POST …/catalog/items/reorder` body — `{ items: [{ id, sort_order }] }`.
 * Route `backend/routes/businesses.js:2504`.
 */
@JsonClass(generateAdapter = true)
data class BusinessCatalogReorderRequest(
    val items: List<BusinessCatalogReorderEntry>,
)

/** `{ message }` ack returned by the catalog delete / reorder routes. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogMessageResponse(
    val message: String? = null,
    val count: Int? = null,
)
