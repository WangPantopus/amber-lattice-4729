package app.pantopus.android.data.api.models.mailbox

import app.pantopus.android.data.api.models.common.JsonArrayValue
import app.pantopus.android.data.api.models.common.JsonValue
import app.pantopus.android.data.api.models.mailbox.v2.MailCard
import app.pantopus.android.data.api.models.mailbox.v2.MailEnclosure
import app.pantopus.android.data.api.models.mailbox.v2.MailInvoice
import app.pantopus.android.data.api.models.mailbox.v2.MailPostmark
import app.pantopus.android.data.api.models.mailbox.v2.MailSummary
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Core mail row — shared between the list and detail responses. Route
 * citations: `backend/routes/mailbox.js:1306` (list), `:1466` (detail).
 */
@JsonClass(generateAdapter = true)
data class MailItem(
    val id: String,
    @Json(name = "recipient_user_id") val recipientUserId: String?,
    @Json(name = "recipient_home_id") val recipientHomeId: String?,
    @Json(name = "delivery_target_type") val deliveryTargetType: String?,
    @Json(name = "delivery_target_id") val deliveryTargetId: String?,
    @Json(name = "address_home_id") val addressHomeId: String?,
    @Json(name = "attn_user_id") val attnUserId: String?,
    @Json(name = "attn_label") val attnLabel: String?,
    @Json(name = "delivery_visibility") val deliveryVisibility: String?,
    @Json(name = "mail_type") val mailType: String?,
    @Json(name = "display_title") val displayTitle: String?,
    @Json(name = "preview_text") val previewText: String?,
    @Json(name = "primary_action") val primaryAction: String?,
    @Json(name = "action_required") val actionRequired: Boolean?,
    @Json(name = "ack_required") val ackRequired: Boolean?,
    @Json(name = "ack_status") val ackStatus: String?,
    val type: String,
    val subject: String?,
    val content: String?,
    @Json(name = "sender_user_id") val senderUserId: String?,
    @Json(name = "sender_business_name") val senderBusinessName: String?,
    @Json(name = "sender_address") val senderAddress: String?,
    val viewed: Boolean = false,
    @Json(name = "viewed_at") val viewedAt: String?,
    val archived: Boolean = false,
    val starred: Boolean = false,
    @Json(name = "payout_amount") val payoutAmount: Double?,
    @Json(name = "payout_status") val payoutStatus: String?,
    val category: String?,
    val tags: List<String> = emptyList(),
    val priority: String = "normal",
    val attachments: List<String>?,
    @Json(name = "expires_at") val expiresAt: String?,
    @Json(name = "created_at") val createdAt: String,
)

/** `GET /api/mailbox` envelope — route `backend/routes/mailbox.js:1306`. */
@JsonClass(generateAdapter = true)
data class MailboxListResponse(
    val mail: List<MailItem>,
    // GET /api/mailbox doesn't send `count` (its totals are in `pagination`);
    // requiring it made every read fail, so Mail search never had mail to search.
    val count: Int? = null,
)

/** `GET /api/mailbox/:id` envelope — route `backend/routes/mailbox.js:1466`. */
@JsonClass(generateAdapter = true)
data class MailDetailResponse(
    val mail: MailDetail,
)

/**
 * Detail payload returned by `GET /api/mailbox/:id`. The backend response
 * inlines every [MailItem] field plus the typed sender + object + links.
 * The DTO captures the per-detail extras explicitly; T6.5b adds the
 * full per-item field set so the generic A17.1 detail can wire every
 * shell slot without a second round-trip.
 */
@JsonClass(generateAdapter = true)
data class MailDetail(
    val id: String,
    val type: String,
    @Json(name = "mail_type") val mailType: String? = null,
    @Json(name = "display_title") val displayTitle: String? = null,
    @Json(name = "preview_text") val previewText: String? = null,
    val subject: String? = null,
    val content: String? = null,
    @Json(name = "content_text") val contentText: String? = null,
    @Json(name = "sender_business_name") val senderBusinessName: String? = null,
    @Json(name = "sender_address") val senderAddress: String? = null,
    /** Who it's from as printed on the item. The server names the sender from it first (`resolveSenderDisplay`). */
    @Json(name = "sender_display") val senderDisplay: String? = null,
    @Json(name = "sender_user_id") val senderUserId: String? = null,
    /** The business a letter was sent as (`Mail.sender_entity_id`); null for a person's own letter and older ones. */
    @Json(name = "sender_entity_id") val senderEntityId: String? = null,
    /**
     * `Mail.sender_trust` — `verified_gov` / `verified_utility` /
     * `verified_business` / `pantopus_user` / `unknown`
     * (`backend/database/schema.sql:7207`).
     */
    @Json(name = "sender_trust") val senderTrust: String? = null,
    /**
     * Free-text `Mail.category` (`bill` / `legal` / `notice` / `receipt` /
     * `community` / `promo` / `other`). Distinct from [mailType]; drives the
     * A17.1 per-category ACTIONS row.
     */
    val category: String? = null,
    @Json(name = "ack_required") val ackRequired: Boolean? = null,
    @Json(name = "ack_status") val ackStatus: String? = null,
    val viewed: Boolean = false,
    @Json(name = "viewed_at") val viewedAt: String? = null,
    /** `Mail.certified` — certified mail its named recipient signs for. */
    val certified: Boolean = false,
    /** When the web first opened it (the apps record [viewedAt]). */
    @Json(name = "opened_at") val openedAt: String? = null,
    /** Certified mail: when the named recipient signed for it. */
    @Json(name = "acknowledged_at") val acknowledgedAt: String? = null,
    val archived: Boolean = false,
    val attachments: List<String>? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "created_at") val createdAt: String,
    val sender: Sender?,
    val `object`: JsonValue?,
    /** Hydrated private contents; `object` can contain only MailObject storage metadata. */
    @Json(name = "object_payload") val objectPayload: JsonValue? = null,
    @Json(name = "content_format") val contentFormat: String?,
    val links: JsonArrayValue = emptyList(),
    /**
     * `Mail.mail_extracted` (jsonb, `backend/database/schema.sql:7201`).
     * Compose writes the ceremonial metadata here at send time —
     * `stationeryTheme` / `inkSelection` / `voicePostscriptUri` /
     * `outcomes` (`backend/routes/mailbox.js:586-603`, persisted at `:2017`).
     * It is the V1 detail route's copy of the same values the V2 item route
     * exposes under `object_payload`, and the backend itself falls back to
     * it (`backend/routes/mailCompose.js:556`).
     */
    @Json(name = "mail_extracted") val mailExtracted: JsonValue? = null,
    /**
     * Set when the letter was deleted or dismissed for the household; members
     * who could see it open it from the notice and restore it.
     */
    val removed: MailRemovedDto? = null,
    /** `Mail.key_facts`: facts read off the item, such as a bill's amount due (`[{field, value}]`). */
    @Json(name = "key_facts") val keyFacts: Any? = null,
    // ── The Mail tab (contract v1), all optional so an older server still decodes. ──
    val kind: String? = null,
    @Json(name = "delivered_at") val deliveredAt: String? = null,
    @Json(name = "special_delivery") val specialDelivery: Boolean = false,
    @Json(name = "from_pantopus") val fromPantopus: Boolean = false,
    val postmark: MailPostmark? = null,
    /** Due, or put on the counter, and not done yet. */
    @Json(name = "on_counter") val onCounter: Boolean = false,
    /** `delivered`, `opened`, `filed` (in the Vault), `shredded` … */
    val lifecycle: String? = null,
    /** `personal` (Me), `home` or `business` (Biz). */
    val drawer: String? = null,
    @Json(name = "vault_folder_id") val vaultFolderId: String? = null,
    @Json(name = "recipient_home_id") val recipientHomeId: String? = null,
    @Json(name = "recipient_name") val recipientName: String? = null,
    @Json(name = "bundle_id") val bundleId: String? = null,
    @Json(name = "bundle_label") val bundleLabel: String? = null,
    @Json(name = "bundle_item_count") val bundleItemCount: Int? = null,
    @Json(name = "page_count") val pageCount: Int? = null,
    /** A booklet's PDF (`Mail.download_url`); null when it came without one. */
    @Json(name = "download_url") val downloadUrl: String? = null,
    @Json(name = "due_date") val dueDate: String? = null,
    /** "Pantopus read this for you" (SRV-2). */
    val summary: MailSummary? = null,
    /** The business invoice a bill came from (SRV-7); Pay goes by its id. */
    val invoice: MailInvoice? = null,
    /** What came inside (SRV-4). */
    val enclosures: List<MailEnclosure>? = null,
    /** Buttons under Pantopus's own letter (the owner's week): words and an address in the app. */
    @Json(name = "letter_actions") val letterActions: List<MailLetterWay>? = null,
    /** When anyone in the household first opened it. */
    @Json(name = "first_opened_at") val firstOpenedAt: String? = null,
    /** A Christmas card (its note is [contentText]); null for everything else. */
    val card: MailCard? = null,
    /** A reply to a Christmas card (plan Part 3; its note is [contentText]); null for everything else. */
    @Json(name = "card_reply") val cardReply: CardReplyFace? = null,
) {
    /** [senderDisplay] when it says something. */
    val printedSender: String?
        get() = senderDisplay?.trim()?.takeIf { it.isNotEmpty() }

    /** [keyFacts] entries that have a field and a value, as label to value; anything else reads as none. */
    val extractedFacts: List<Pair<String, String>>
        get() =
            (keyFacts as? List<*>).orEmpty().mapNotNull { entry ->
                val fact = entry as? Map<*, *>
                val field = (fact?.get("field") as? String)?.trim().orEmpty()
                val value =
                    when (val raw = fact?.get("value")) {
                        is String -> raw.trim()
                        is Number -> raw.toString()
                        else -> ""
                    }
                if (field.isEmpty() || value.isEmpty()) null else field to value
            }

    /**
     * Stationery theme when this mail came out of the Ceremonial Mail
     * compose flow — the signal RN uses to redirect the generic detail into
     * the ceremonial open experience (`src/app/mailbox/detail.tsx:43-49`).
     * Null for ordinary mail.
     */
    val stationeryTheme: String?
        get() = (mailExtracted?.get("stationeryTheme") as? String)?.takeIf { it.isNotEmpty() }

    /**
     * The person who sent it, or, for a letter sent as a business, the business
     * (`backend/utils/mailSenderView.js`): its id (null on letters stored before the
     * business was recorded) and name, no username.
     */
    @JsonClass(generateAdapter = true)
    data class Sender(
        val id: String?,
        val username: String?,
        /** Raw `users.name`; null for slim sign-up accounts (v2 already allows this). */
        val name: String?,
    )
}

/** `PATCH /api/mailbox/:id/ack` response — route `backend/routes/mailbox.js:2702`. */
@JsonClass(generateAdapter = true)
data class AckResponse(
    val message: String,
    val ackStatus: String,
)

/** `PATCH /api/mailbox/:id/view` response — route `backend/routes/mailbox.js:2768`. */
@JsonClass(generateAdapter = true)
data class MarkMailViewedResponse(
    val message: String,
    val alreadyViewed: Boolean,
)

/** `PATCH /api/mailbox/:id/archive` body — route `backend/routes/mailbox.js:2860`. */
@JsonClass(generateAdapter = true)
data class ArchiveMailRequest(
    val archived: Boolean,
)

/** `PATCH /api/mailbox/:id/archive` response. */
@JsonClass(generateAdapter = true)
data class ArchiveMailResponse(
    val message: String,
)

/**
 * `removed` on `GET /api/mailbox/:id`: `deleted` (restorable until
 * [restorableUntil], 30 days) or `dismissed` for the household.
 */
@JsonClass(generateAdapter = true)
data class MailRemovedDto(
    val action: String,
    @Json(name = "by_name") val byName: String? = null,
    @Json(name = "restorable_until") val restorableUntil: String? = null,
) {
    val isDeleted: Boolean
        get() = action == "deleted"
}

/** `GET /api/mailbox/deleted` response, newest first. */
@JsonClass(generateAdapter = true)
data class ShreddedMailResponse(
    val mail: List<ShreddedMailDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ShreddedMailDto(
    val id: String,
    @Json(name = "display_title") val displayTitle: String? = null,
    val subject: String? = null,
    @Json(name = "deleted_at") val deletedAt: String,
    @Json(name = "restorable_until") val restorableUntil: String,
    @Json(name = "deleted_by_name") val deletedByName: String? = null,
    @Json(name = "deleted_by_me") val deletedByMe: Boolean? = null,
)

/** `POST /api/mailbox/:id/restore` response. */
@JsonClass(generateAdapter = true)
data class RestoreMailResponse(
    val message: String,
)

/** A button under Pantopus's own letter: its words, and an address in the app (`/app/…`). */
@JsonClass(generateAdapter = true)
data class MailLetterWay(
    val label: String,
    val href: String,
)
