package app.pantopus.android.data.api.models.businesses

import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave D: a catalog read from a website, photos, a file or a trade pack (`backend/routes/businessCatalogImport.js`),
// reviewed on the phone and published in one go.

@JsonClass(generateAdapter = true)
data class CatalogImportUrlRequest(
    val url: String,
)

@JsonClass(generateAdapter = true)
data class CatalogImportTemplateRequest(
    @Json(name = "template_key") val templateKey: String,
)

/** One category the import found; [tempId] lives as long as the job. */
@JsonClass(generateAdapter = true)
data class CatalogImportCategoryDto(
    @Json(name = "temp_id") val tempId: String,
    val name: String = "",
    @Json(name = "sort_order") val sortOrder: Int? = null,
)

/** One line the import found, as it came. */
@JsonClass(generateAdapter = true)
data class CatalogImportItemDto(
    @Json(name = "temp_id") val tempId: String,
    val selected: Boolean? = null,
    @Json(name = "category_temp_id") val categoryTempId: String? = null,
    val name: String = "",
    val description: String? = null,
    val kind: String? = null,
    /** Null: no single price was printed. Never guessed. */
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_max_cents") val priceMaxCents: Int? = null,
    @Json(name = "price_unit") val priceUnit: String? = null,
    @Json(name = "duration_minutes") val durationMinutes: Int? = null,
    val modifiers: List<CatalogModifierGroupDto>? = null,
    @Json(name = "source_image_url") val sourceImageUrl: String? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    /** The live item this line will update, when there is one. */
    @Json(name = "duplicate_of_item_id") val duplicateOfItemId: String? = null,
    /** `exact`, or `ai_extracted`: read from pictures or page text, so its price wants a look. */
    val confidence: String? = null,
)

/** An import, running or done. */
@JsonClass(generateAdapter = true)
data class CatalogImportJobDto(
    val id: String,
    val lane: String? = null,
    @Json(name = "source_ref") val sourceRef: String? = null,
    @Json(name = "detected_platform") val detectedPlatform: String? = null,
    /** `running`, `ready_for_review`, `failed`, `published` or `expired`. */
    val status: String = "",
    @Json(name = "progress_message") val progressMessage: String? = null,
    @Json(name = "item_count") val itemCount: Int? = null,
    val categories: List<CatalogImportCategoryDto>? = null,
    val items: List<CatalogImportItemDto>? = null,
    val warnings: List<String>? = null,
    @Json(name = "error_code") val errorCode: String? = null,
    @Json(name = "error_message") val errorMessage: String? = null,
    /** Which other ways in to offer, best first: `photos`, `csv`, `template`, `url`, `pos`. */
    @Json(name = "suggested_lanes") val suggestedLanes: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class CatalogImportJobResponse(
    val job: CatalogImportJobDto,
)

/** A trade pack to start from. */
@JsonClass(generateAdapter = true)
data class CatalogTemplateDto(
    val key: String,
    val label: String = "",
    @Json(name = "business_type") val businessType: String? = null,
    @Json(name = "item_count") val itemCount: Int = 0,
    @Json(name = "sample_items") val sampleItems: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class CatalogTemplatesResponse(
    val recommended: List<CatalogTemplateDto>? = null,
    val all: List<CatalogTemplateDto>? = null,
)

/** A kept line, as the owner left it. Written by hand ([CatalogPublishRequest.toJson]) so a cleared price goes as null. */
data class CatalogPublishItem(
    val tempId: String,
    val categoryTempId: String?,
    val name: String,
    val kind: String,
    val priceCents: Int?,
    val priceMaxCents: Int?,
    val priceUnit: String?,
    val durationMinutes: Int?,
    val isOrderable: Boolean,
    val enableBooking: Boolean,
)

/** `POST …/jobs/:jobId/publish`: only the lines the owner kept. What isn't sent stays as the import read it. */
data class CatalogPublishRequest(
    val categories: List<CatalogImportCategoryDto>,
    val items: List<CatalogPublishItem>,
    val autoEnableBooking: Boolean,
    val enableOrderingNow: Boolean,
    val replaceDuplicates: Boolean = true,
)

/** Why publishing didn't switch something on, and which screen mends it (`hours`, `location`). */
@JsonClass(generateAdapter = true)
data class CatalogPublishBlockDto(
    val code: String? = null,
    val text: String? = null,
    val fix: String? = null,
)

/** What publishing made. */
@JsonClass(generateAdapter = true)
data class CatalogPublishResultDto(
    @Json(name = "created_count") val createdCount: Int = 0,
    @Json(name = "updated_count") val updatedCount: Int = 0,
    @Json(name = "skipped_count") val skippedCount: Int? = null,
    @Json(name = "images_rehosted_count") val imagesRehostedCount: Int? = null,
    @Json(name = "images_pending_count") val imagesPendingCount: Int? = null,
    @Json(name = "orderable_count") val orderableCount: Int = 0,
    @Json(name = "bookable_count") val bookableCount: Int = 0,
    @Json(name = "quote_count") val quoteCount: Int? = null,
    @Json(name = "ordering_enabled") val orderingEnabled: Boolean? = null,
    @Json(name = "payout_ready") val payoutReady: Boolean? = null,
    @Json(name = "pay_at_pickup_enabled") val payAtPickupEnabled: Boolean? = null,
    @Json(name = "booking_blocked") val bookingBlocked: CatalogPublishBlockDto? = null,
    @Json(name = "ordering_blocked") val orderingBlocked: CatalogPublishBlockDto? = null,
)
