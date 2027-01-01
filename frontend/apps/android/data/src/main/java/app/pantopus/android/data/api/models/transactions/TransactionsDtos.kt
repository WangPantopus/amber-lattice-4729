package app.pantopus.android.data.api.models.transactions

import app.pantopus.android.data.api.models.reviews.ReviewableDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * `GET /api/me/transactions`: everything a person has with businesses (and bookings and requests with people), one row a
 * job. Every amount, status and date comes as words from the server; nothing is worked out here.
 */

/** Who it is with: a business, or a person for their own booking page or request. */
@JsonClass(generateAdapter = true)
data class TransactionPartyDto(
    val id: String? = null,
    val type: String? = null,
    val name: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    val verified: Boolean = false,
)

/** What waits for this person: `pay`, `pay_booking`, `answer_quote`, `answer_new_time`. */
@JsonClass(generateAdapter = true)
data class TransactionActionDto(
    val key: String? = null,
    val text: String? = null,
)

/** One payment's receipt. */
@JsonClass(generateAdapter = true)
data class TransactionReceiptDto(
    val label: String? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    val url: String? = null,
)

@JsonClass(generateAdapter = true)
data class TransactionDto(
    val key: String,
    /** `invoice` · `booking` · `quote` · `package` · `plan`. */
    val kind: String,
    val id: String,
    @Json(name = "kind_text") val kindText: String? = null,
    val title: String? = null,
    val business: TransactionPartyDto? = null,
    val status: String? = null,
    @Json(name = "status_text") val statusText: String? = null,
    @Json(name = "detail_text") val detailText: String? = null,
    @Json(name = "date_text") val dateText: String? = null,
    @Json(name = "when_text") val whenText: String? = null,
    /** When a booking, a quote's job or a plan starts (ISO 8601); the nav simplification counts today's bookings by it. */
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "refunded_text") val refundedText: String? = null,
    /** The person's bank sent a refund back: what became of the money, in a sentence ([detailText] says the same). */
    @Json(name = "refund_note") val refundNote: String? = null,
    @Json(name = "needs_action") val needsAction: Boolean = false,
    val action: TransactionActionDto? = null,
    @Json(name = "can_review") val canReview: Boolean = false,
    val review: ReviewableDto? = null,
    val receipts: List<TransactionReceiptDto> = emptyList(),
    /** The paper there is before it's paid: an unpaid invoice's, or a quote's. */
    @Json(name = "pdf_url") val pdfUrl: String? = null,
    @Json(name = "deep_link") val deepLink: String? = null,
)

@JsonClass(generateAdapter = true)
data class TransactionsPageDto(
    val items: List<TransactionDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
    /** With the first page only. */
    @Json(name = "action_needed_count") val actionNeededCount: Int? = null,
)
