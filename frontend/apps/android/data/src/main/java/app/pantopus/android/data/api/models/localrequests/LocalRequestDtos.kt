package app.pantopus.android.data.api.models.localrequests

import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteLineItem
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.ToJson

// Local requests (`backend/routes/localRequests.js`): new public tasks shown to a business that asked for such work. What can
// be chosen, what fits, the words and the price are the server's. Mirrors iOS `LocalRequestDTOs`.

/** A kind of work a business can choose. */
@JsonClass(generateAdapter = true)
data class LocalRequestKindDto(
    val key: String,
    val label: String,
    /** False for licensed work without that license in force. */
    val available: Boolean,
)

@JsonClass(generateAdapter = true)
data class LocalRequestOptionsDto(
    val kinds: List<LocalRequestKindDto>,
    @Json(name = "radius_miles") val radiusMiles: List<Int>,
    @Json(name = "per_day") val perDay: List<Int>,
    @Json(name = "max_kinds") val maxKinds: Int,
)

/** `GET …/local-requests`. */
@JsonClass(generateAdapter = true)
data class LocalRequestSettingsDto(
    val on: Boolean,
    val kinds: List<String>,
    @Json(name = "radius_miles") val radiusMiles: Int,
    @Json(name = "per_day") val perDay: Int,
    @Json(name = "min_job_cents") val minJobCents: Int? = null,
    val paused: Boolean,
    /** Null while it is paused until somebody starts it again. */
    @Json(name = "paused_until") val pausedUntil: String? = null,
    @Json(name = "paused_until_text") val pausedUntilText: String? = null,
    /** Sent back with a change, so it never goes over somebody else's. */
    val revision: Int,
    /** What keeps tasks from being shown, the first to do first. A later server may name one this app doesn't know. */
    val needs: List<String>,
    @Json(name = "kinds_without_licence") val kindsWithoutLicence: List<String>,
    val options: LocalRequestOptionsDto,
)

/** `PUT …/local-requests` body. */
@JsonClass(generateAdapter = true)
data class SaveLocalRequestSettings(
    @Json(name = "expected_revision") val expectedRevision: Int,
    val on: Boolean,
    val kinds: List<String>,
    @Json(name = "radius_miles") val radiusMiles: Int,
    @Json(name = "per_day") val perDay: Int,
    @Json(name = "min_job_cents") val minJobCents: Int?,
)

/** `POST …/local-requests/pause` body: `tomorrow`, `monday` or `open`; null starts again. */
@JsonClass(generateAdapter = true)
data class PauseLocalRequests(
    @Json(name = "expected_revision") val expectedRevision: Int,
    val until: String?,
)

/** Moshi leaves a null out, and the server asks for every key: no smallest job, and starting again, go as null. */
class LocalRequestNullsJsonAdapter {
    @ToJson
    fun toJson(
        writer: JsonWriter,
        value: SaveLocalRequestSettings,
    ) = writer.withNulls {
        name("expected_revision").value(value.expectedRevision)
        name("on").value(value.on)
        name("kinds").beginArray()
        value.kinds.forEach { value(it) }
        endArray()
        name("radius_miles").value(value.radiusMiles)
        name("per_day").value(value.perDay)
        name("min_job_cents").value(value.minJobCents)
    }

    @ToJson
    fun toJson(
        writer: JsonWriter,
        value: PauseLocalRequests,
    ) = writer.withNulls {
        name("expected_revision").value(value.expectedRevision)
        name("until").value(value.until)
    }

    private fun JsonWriter.withNulls(keys: JsonWriter.() -> Unit) {
        val before = serializeNulls
        serializeNulls = true
        try {
            beginObject()
            keys()
            endObject()
        } finally {
            serializeNulls = before
        }
    }
}

/**
 * A public task as the business may read it: the area and about how far, never the address, a name or how many others have
 * it.
 */
@JsonClass(generateAdapter = true)
data class LocalRequestDto(
    /** The public task's id. */
    val id: String,
    val title: String,
    val description: String = "",
    @Json(name = "kind_label") val kindLabel: String,
    /** "about 3 mi". */
    @Json(name = "distance_text") val distanceText: String? = null,
    @Json(name = "when_text") val whenText: String? = null,
    @Json(name = "price_text") val priceText: String,
) {
    /** "Lawn & landscaping · about 3 mi · Sat, Jan 16 · $95". */
    val facts: String
        get() = listOfNotNull(kindLabel, distanceText, whenText, priceText).filter { it.isNotBlank() }.joinToString(" · ")
}

/** `GET …/local-requests/open`. */
@JsonClass(generateAdapter = true)
data class LocalRequestListDto(
    val leads: List<LocalRequestDto>,
    val on: Boolean,
    val paused: Boolean,
    @Json(name = "paused_until_text") val pausedUntilText: String? = null,
)

/**
 * `POST …/local-requests/:gigId/quote` body: a quote, without who it is for (the server knows, and doesn't say), and who
 * brought the customer as the preview said it, since that decides the fee that was shown.
 */
@JsonClass(generateAdapter = true)
data class LocalRequestQuote(
    @Json(name = "fee_basis") val feeBasis: String,
    val title: String? = null,
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    val note: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/** `POST …/local-requests/:gigId/quote/preview` body. */
@JsonClass(generateAdapter = true)
data class LocalRequestQuotePreview(
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
)

/** `POST …/local-requests/:gigId/pass` body: `too_far`, `too_busy`, `not_our_work`, `price`, or nothing said. */
@JsonClass(generateAdapter = true)
data class PassLocalRequest(
    val reason: String? = null,
)

@JsonClass(generateAdapter = true)
data class PassedLocalRequest(
    val passed: Boolean = true,
)
