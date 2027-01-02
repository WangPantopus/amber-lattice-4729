@file:Suppress("PackageNaming", "UnusedParameter")

package app.pantopus.android.data.api.models.businesses

import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import com.squareup.moshi.FromJson
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.ToJson

/**
 * Custom Moshi serializer for [BusinessCatalogItemRequest].
 *
 * The catalog editor owns every key it sends, so a cleared price / max
 * price / price unit / duration / category has to reach the backend as an
 * explicit JSON `null` — `createCatalogItemSchema` and
 * `updateCatalogItemSchema` both `.allow(null)` on those keys
 * (`backend/routes/businesses.js:233-260`). Moshi omits nulls by default,
 * which would silently make "clear the price" a no-op, so this adapter
 * flips `serializeNulls` for the duration of the object.
 *
 * Registered in `NetworkModule.provideMoshi` ahead of the generic Kotlin
 * factory so it wins the lookup — same pattern as
 * `UploadEvidenceRequestJsonAdapter`.
 */
class BusinessCatalogItemRequestJsonAdapter {
    @ToJson
    fun toJson(
        writer: JsonWriter,
        value: BusinessCatalogItemRequest,
    ) {
        val previous = writer.serializeNulls
        writer.serializeNulls = true
        try {
            writer.beginObject()
            writer.name("name").value(value.name)
            writer.name("description").value(value.description)
            writer.name("kind").value(value.kind)
            writer.name("status").value(value.status)
            writer.name("price_cents").value(value.priceCents)
            writer.name("price_max_cents").value(value.priceMaxCents)
            writer.name("price_unit").value(value.priceUnit)
            writer.name("duration_minutes").value(value.durationMinutes)
            writer.name("is_featured").value(value.isFeatured)
            writer.name("category_id").value(value.categoryId)
            value.clientRequestId?.let { writer.name("client_request_id").value(it) }
            value.isOrderable?.let { writer.name("is_orderable").value(it) }
            if (value.sendsStock) {
                writer.name("track_inventory").value(value.stockQuantity != null)
                writer.name("stock_quantity").value(value.stockQuantity)
                writer.name("seen_quantity").value(value.seenQuantity)
            }
            if (value.sendsPhoto) {
                writer.name("image_url").value(value.imageUrl)
                writer.name("image_file_id").value(value.imageFileId)
            }
            value.soldAt?.let { places ->
                writer.name("available_at_location_ids").beginArray()
                places.forEach { writer.value(it) }
                writer.endArray()
            }
            if (value.sendsMaking) {
                writer.name("prep_minutes").value(value.prepMinutes)
                writer.name("modifiers")
                writeOptions(writer, value.modifiers)
            }
            writeSizes(writer, value.sizes)
            // Asked where they are counted for the first time: what was sold meanwhile isn't counted back in.
            if (value.sizes is CatalogSizesToSend.Counted && !value.sendsStock) writer.name("seen_quantity").value(value.seenQuantity)
            writer.endObject()
        } finally {
            writer.serializeNulls = previous
        }
    }

    /** `option_counts`: left out where nothing changed, null to go back to one count. A size with no `seen` has none. */
    private fun writeSizes(
        writer: JsonWriter,
        sizes: CatalogSizesToSend,
    ) {
        when (sizes) {
            CatalogSizesToSend.Unchanged -> Unit
            CatalogSizesToSend.Ended -> writer.name("option_counts").nullValue()
            is CatalogSizesToSend.Counted -> {
                writer.name("option_counts").beginObject()
                writer.name("group_id").value(sizes.groupId)
                writer.name("counts").beginArray()
                sizes.counts.forEach { count ->
                    writer.beginObject()
                    writer.name("option_id").value(count.optionId)
                    writer.name("left").value(count.left)
                    count.seen?.let { writer.name("seen").value(it) }
                    writer.endObject()
                }
                writer.endArray()
                writer.endObject()
            }
        }
    }

    /** The choices as `modifiers` takes them; nothing in one is null. */
    private fun writeOptions(
        writer: JsonWriter,
        groups: List<CatalogModifierGroupDto>,
    ) {
        writer.beginArray()
        groups.forEach { group ->
            writer.beginObject()
            writer.name("id").value(group.id)
            writer.name("name").value(group.name)
            writer.name("required").value(group.required == true)
            writer.name("max_select").value(group.maxSelect ?: 1)
            writer.name("options").beginArray()
            group.options.orEmpty().forEach { option ->
                writer.beginObject()
                writer.name("id").value(option.id)
                writer.name("name").value(option.name)
                writer.name("price_delta_cents").value(option.priceDeltaCents ?: 0)
                writer.endObject()
            }
            writer.endArray()
            writer.endObject()
        }
        writer.endArray()
    }

    /**
     * Deserialization isn't supported — this DTO is request-only. A future
     * caller that tries to round-trip it fails loudly rather than getting a
     * half-default instance.
     */
    @FromJson
    fun fromJson(reader: JsonReader): BusinessCatalogItemRequest =
        error("BusinessCatalogItemRequest is request-only; deserialization is not supported.")
}
