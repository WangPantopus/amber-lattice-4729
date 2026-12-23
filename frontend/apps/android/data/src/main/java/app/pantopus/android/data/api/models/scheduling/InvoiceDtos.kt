@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import app.pantopus.android.data.api.models.businesses.InvoiceRefund
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Business invoices (gig-system reuse). `GET /invoices`, `GET /invoices/:id`,
 * `POST /invoices/:id/send` (business-only). `line_items` is a flexible array.
 */
@JsonClass(generateAdapter = true)
data class InvoiceDto(
    val id: String,
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "recipient_user_id") val recipientUserId: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "subtotal_cents") val subtotalCents: Int? = null,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    val currency: String? = null,
    /** BusinessInvoice lifecycle: draft / sent / viewed / paid / void / overdue. */
    val status: String? = null,
    @Json(name = "due_date") val dueDate: String? = null,
    @Json(name = "paid_at") val paidAt: String? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    /** `pay_link` / `counter_qr` for one paid from its link or at the counter; null or `invoice` for one sent by name. */
    @Json(name = "way_in") val wayIn: String? = null,
    @Json(name = "line_items") val lineItems: List<Map<String, Any?>>? = null,
    @Json(name = "created_at") val createdAt: String? = null,
) {
    val refund: InvoiceRefund?
        get() = InvoiceRefund.of(status?.lowercase(), paidAt, refundedCents, totalCents)

    /** The status its pill says: the row's own, or what a refund made of it. Null on a row without one. */
    val shownStatus: String?
        get() = refund?.wire ?: status

    /** What went back: all of it when refunded in full, also where only the status says so. */
    val refundedBackCents: Int
        get() = if (refund == InvoiceRefund.Full) maxOf(refundedCents ?: 0, totalCents ?: 0) else refundedCents ?: 0
}

/** `GET /invoices` — `{ invoices: [...] }`. */
@JsonClass(generateAdapter = true)
data class GetInvoicesResponse(
    val invoices: List<InvoiceDto> = emptyList(),
)

/** `GET /invoices/:id` — `{ invoice: … }`. */
@JsonClass(generateAdapter = true)
data class InvoiceResponse(
    val invoice: InvoiceDto,
)
