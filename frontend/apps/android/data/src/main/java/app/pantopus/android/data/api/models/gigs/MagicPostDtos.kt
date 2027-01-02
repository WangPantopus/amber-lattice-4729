@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.gigs

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.time.OffsetDateTime

private const val MAX_UNDO_WINDOW_MS = 10_000L

/**
 * A12.8 — body for `POST /api/gigs/magic-post`
 * (`backend/routes/magicTask.js:397`). Both the magic and the classic
 * (manual-category) wizard paths post through this shape; `source_flow`
 * distinguishes them. The `draft` reuses [MagicDraftDto] so the parse
 * round-trips without re-mapping.
 */
@JsonClass(generateAdapter = true)
data class MagicPostBody(
    /** Raw describe text (min 3 chars — falls back to title + description on the classic path). */
    val text: String,
    val draft: MagicDraftDto,
    val location: MagicPostLocation? = null,
    /** Persona switching deferred — always null for now. */
    @Json(name = "beneficiary_user_id") val beneficiaryUserId: String? = null,
    /** "magic" | "classic". */
    @Json(name = "source_flow") val sourceFlow: String = "magic",
    /** "instant_accept" | "curated_offers" | "quotes". */
    @Json(name = "engagement_mode") val engagementMode: String? = null,
    /** The saved card a paid Need now task is held on when someone accepts. */
    @Json(name = "hold_payment_method_id") val holdPaymentMethodId: String? = null,
    /** T6.0b — "in_person" | "drop_off" | "remote" | "hybrid". */
    @Json(name = "task_format") val taskFormat: String? = null,
    @Json(name = "ai_confidence") val aiConfidence: Double? = null,
    /** Last raw backend draft, echoed for analytics (any object passes the Joi schema). */
    @Json(name = "ai_draft_json") val aiDraftJson: MagicDraftDto? = null,
    /** One for each form: sent again, however late, it is the same task. An older server leaves it aside. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** Location block on the magic-post body. `place_id` stays snake_case (backend Joi). */
@JsonClass(generateAdapter = true)
data class MagicPostLocation(
    /** "home" | "address" | "current" | "custom". */
    val mode: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val address: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zip: String? = null,
    val homeId: String? = null,
    @Json(name = "place_id") val placeId: String? = null,
)

/** `201` envelope from `POST /api/gigs/magic-post`. */
@JsonClass(generateAdapter = true)
data class MagicPostResponse(
    val message: String? = null,
    val gig: MagicPostGigDto,
    @Json(name = "nearby_helpers") val nearbyHelpers: Int? = null,
    @Json(name = "notified_count") val notifiedCount: Int? = null,
    /** This form was posted before: [gig] is the task it made then, as it stands now. */
    @Json(name = "already_posted") val alreadyPosted: AlreadyPostedDto? = null,
)

/** Whether a form was posted, and the task it made. */
@JsonClass(generateAdapter = true)
data class GigPostedResponse(
    val posted: Boolean = false,
    val gig: MagicPostGigDto? = null,
    @Json(name = "already_posted") val alreadyPosted: AlreadyPostedDto? = null,
)

/** What a person reads instead of a second task, and whether they can still change the first. */
@JsonClass(generateAdapter = true)
data class AlreadyPostedDto(
    val notice: String = "",
    @Json(name = "can_edit") val canEdit: Boolean = false,
)

/** The created gig + undo metadata riding the magic-post response. */
@JsonClass(generateAdapter = true)
data class MagicPostGigDto(
    val id: String,
    val title: String? = null,
    val status: String? = null,
    @Json(name = "undo_window_ms") val reportedUndoWindowMs: Long? = null,
    @Json(name = "can_undo") val canUndo: Boolean? = null,
    @Json(name = "undo_expires_at") val undoExpiresAt: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
) {
    /** Time left when the composer reads the receipt. The server starts the clock before sending its reply. */
    val undoWindowMs: Long?
        get() {
            if (canUndo == false || id.isBlank()) return 0L
            val window = reportedUndoWindowMs?.coerceIn(0L, MAX_UNDO_WINDOW_MS)
            // Older replies may have only a creation time and duration, or just the duration.
            val anchor = undoExpiresAt ?: createdAt ?: return window
            val limit = window ?: MAX_UNDO_WINDOW_MS
            val deadline =
                runCatching {
                    val instant = OffsetDateTime.parse(anchor).toInstant()
                    if (undoExpiresAt == null) instant.plusMillis(limit).toEpochMilli() else instant.toEpochMilli()
                }.getOrNull() ?: return 0L
            val now = System.currentTimeMillis()
            return if (deadline <= now) 0L else minOf(limit, deadline - now)
        }
}

/** Envelope from `POST /api/gigs/:gigId/undo` (`magicTask.js:682`). */
@JsonClass(generateAdapter = true)
data class MagicUndoResponse(
    val message: String? = null,
    val gigId: String? = null,
)

/** Envelope from `GET /api/gigs/templates/library` (`magicTask.js:326`). */
@JsonClass(generateAdapter = true)
data class GigTemplatesResponse(
    val templates: List<GigTemplateDto> = emptyList(),
)

/** One static smart-template chip for the empty describe state. */
@JsonClass(generateAdapter = true)
data class GigTemplateDto(
    val id: String,
    val label: String,
    /** Emoji glyph, e.g. "🛋️". */
    val icon: String? = null,
    val template: GigTemplateSeedDto? = null,
)

/** Seed fields inside a smart template (subset of the draft shape). */
@JsonClass(generateAdapter = true)
data class GigTemplateSeedDto(
    val title: String? = null,
    val category: String? = null,
    val tags: List<String>? = null,
    @Json(name = "pay_type") val payType: String? = null,
    @Json(name = "schedule_type") val scheduleType: String? = null,
)
