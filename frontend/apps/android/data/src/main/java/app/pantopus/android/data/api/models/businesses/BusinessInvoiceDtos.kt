package app.pantopus.android.data.api.models.businesses

import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.money.MoneyPartyDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * DTOs for the recipient-side business-invoice routes in
 * `backend/routes/businesses.js` (mounted under `/api/businesses`). Columns
 * mirror the `BusinessInvoice` table (`database/schema.sql:5107`):
 * `line_items` jsonb plus `subtotal_cents` / `fee_cents` / `total_cents` /
 * `currency` / `status` / `due_date` / `memo` / `paid_at`. Money is only ever
 * formatted on the client — never re-derived.
 */

/**
 * `GET /api/businesses/invoices/{id}` and
 * `POST /api/businesses/invoices/{id}/confirm` both answer `{ invoice }`.
 */
@JsonClass(generateAdapter = true)
data class BusinessInvoiceResponse(
    val invoice: BusinessInvoiceDto,
    /**
     * The payer's quote (Wave A): the server's lines and total, and the tip choices when [InvoicePayQuoteDto.tipsOn].
     * Only the payer's `GET api/businesses/invoices/{id}` carries it; null on a plan's check.
     */
    val pay: InvoicePayQuoteDto? = null,
    /** Confirming a counter payment answers its green screen too. */
    @Json(name = "paid_screen") val paidScreen: PaidScreenDto? = null,
)

/** `GET /api/businesses/invoices/received` — backend/routes/businesses.js:4747. */
@JsonClass(generateAdapter = true)
data class BusinessInvoicesResponse(
    val invoices: List<BusinessInvoiceDto> = emptyList(),
    /** `{ page, page_size, total }`, to know when every page has been read. */
    val pagination: BusinessInvoicePaginationDto? = null,
)

/** One `BusinessInvoice` row plus the joined billing business. */
@JsonClass(generateAdapter = true)
data class BusinessInvoiceDto(
    val id: String,
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "recipient_user_id") val recipientUserId: String? = null,
    @Json(name = "gig_id") val gigId: String? = null,
    @Json(name = "line_items") val lineItems: List<BusinessInvoiceLineItemDto> = emptyList(),
    /** Sum of the line items, in cents (server-computed). */
    @Json(name = "subtotal_cents") val subtotalCents: Int = 0,
    /**
     * Platform fee in cents. Deducted from the *business* payout — it is NOT
     * added to what the recipient owes (`businesses.js:4796`).
     */
    @Json(name = "fee_cents") val feeCents: Int = 0,
    /** What the recipient owes, in cents. */
    @Json(name = "total_cents") val totalCents: Int = 0,
    /** ISO-4217, lowercase server-side (`usd`). */
    val currency: String? = null,
    /** `draft | sent | viewed | paid | void | overdue`. */
    val status: String = "sent",
    @Json(name = "due_date") val dueDate: String? = null,
    val memo: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "paid_at") val paidAt: String? = null,
    val business: BusinessInvoicePartyDto? = null,
    /**
     * Joined only on the biller-side list/detail reads
     * (`recipient:recipient_user_id(…)`, `businesses.js:4863`). Null on the
     * recipient-side routes, which join [business] instead. Someone who paid a
     * pay-link or the counter is a first name and last initial ("Dana L.").
     */
    val recipient: BusinessInvoicePartyDto? = null,
    // ─── Wave A (business money) ─────────────────────────────────────
    /** Pass-through sales tax, in cents. */
    @Json(name = "tax_cents") val taxCents: Int = 0,
    /** The tip the payer added, in cents (0 until paid). */
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    /** Whether the payer is offered a tip. */
    @Json(name = "tips_on") val tipsOn: Boolean = false,
    @Json(name = "payment_id") val paymentId: String? = null,
    /** The quote this invoice bills, when there is one: its review may be listed under the quote. */
    @Json(name = "quote_id") val quoteId: String? = null,
    /** The staff's own note of who a pay-link is for (business side only). */
    @Json(name = "customer_label") val customerLabel: String? = null,
    /** The address a pay-link was emailed to (business side only). */
    @Json(name = "recipient_email") val recipientEmail: String? = null,
    /** Business side: `invoice` · `pay_link` · `counter_qr`. */
    val kind: String? = null,
    /** Business side: the link to copy, for an open pay-link only. */
    @Json(name = "pay_link_url") val payLinkUrl: String? = null,
    // ─── Money loop (Dec 3) ──────────────────────────────────────────
    /** `person_request` for a person's request, `person_pay` for a person's payment; null for a business's invoice. */
    @Json(name = "way_in") val wayIn: String? = null,
    /** Who asked: a business, or a person by their chat name. */
    val from: MoneyPartyDto? = null,
    /** The payer's view of the state (`to_pay`, `paid`, `cancelled`, `declined`, `refunded`, `partly_refunded`). */
    val state: String? = null,
    /** [state] in words for the payer ("To pay", "Declined", …). */
    val label: String? = null,
    /** The payer's bank sent a refund back: what became of the money, in a sentence. */
    @Json(name = "refund_note") val refundNote: String? = null,
) {
    /** A person's request (not a business's invoice): the received list's `kind`, or the invoice's `way_in`. */
    val isPersonRequest: Boolean
        get() = kind == "request" || wayIn == "person_request"

    /** What was refunded: the server's own word when it says one, else read from the row. */
    val refund: InvoiceRefund?
        get() = InvoiceRefund.of(state) ?: InvoiceRefund.of(status, paidAt, refundedCents, totalCents)

    /** Paid, then refunded in full. The server leaves it `void` and keeps when it was paid. */
    val isRefunded: Boolean
        get() = refund == InvoiceRefund.Full

    /** What went back: all of it when refunded in full, also where only the status says so. */
    val refundedBackCents: Int
        get() = if (isRefunded && refundNote == null) maxOf(refundedCents, totalCents) else refundedCents

    /** "Refunded", or for a payer whose bank sent it back how that stands ("Being refunded again"). */
    val refundLabel: String?
        get() = refund?.let { if (refundNote == null) it.label else label?.takeIf(String::isNotBlank) ?: REFUND_CAME_BACK }

    /** The status its pill says on the business's screens: the row's own, or what a refund made of it. */
    val shownStatus: String
        get() = refund?.wire ?: status.lowercase()

    /** Who asked, by name: the person or the business. */
    val askerName: String
        get() = from?.name?.trim()?.takeIf { it.isNotEmpty() } ?: business?.displayName ?: "Business"
}

/**
 * One entry of the invoice's `line_items` jsonb array (`createInvoiceSchema`,
 * `backend/routes/businesses.js:4549`).
 */
@JsonClass(generateAdapter = true)
data class BusinessInvoiceLineItemDto(
    val description: String = "",
    /** Unit price in cents. */
    @Json(name = "amount_cents") val amountCents: Int = 0,
    val quantity: Int = 1,
)

/** Joined `business:business_user_id(id, name, username, profile_picture_url)`. */
@JsonClass(generateAdapter = true)
data class BusinessInvoicePartyDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
) {
    /** Best display name for the billing business. */
    val displayName: String
        get() = displayName("Business")

    /**
     * Best display name with a caller-chosen fallback — the same join is
     * reused for the *recipient* on the biller-side reads, where "Business"
     * would be the wrong word.
     */
    fun displayName(fallback: String): String =
        name?.trim()?.takeIf { it.isNotEmpty() }
            ?: MadeUpUsername.chosen(username)
            ?: fallback
}

/**
 * Body for `POST /api/businesses/invoices/{id}/pay`. `payment_method_id` is
 * optional — omitted, Stripe's PaymentSheet collects the method.
 */
@JsonClass(generateAdapter = true)
data class PayInvoiceRequest(
    @Json(name = "payment_method_id") val paymentMethodId: String? = null,
    /** The tip the payer chose (Wave A). Left out when the invoice offers no tip, exactly as before. */
    @Json(name = "tip_cents") val tipCents: Int? = null,
    /** The total the payer saw; the server answers 409 `QUOTE_CHANGED` with a fresh quote when it differs. */
    @Json(name = "expected_total_cents") val expectedTotalCents: Int? = null,
    /** A clipped mail coupon to take off this payment (Wave E); left out when none is used. */
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
)

/** Body for `POST /api/businesses/invoices/{id}/quote`: price a tip, nothing saved. */
@JsonClass(generateAdapter = true)
data class InvoiceQuoteRequest(
    @Json(name = "tip_cents") val tipCents: Int,
    /** A clipped mail coupon to price in (Wave E); left out when none is used. */
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
)

/** `POST /api/businesses/invoices/{id}/quote` → `{ pay }`. */
@JsonClass(generateAdapter = true)
data class InvoiceQuoteResponse(
    val pay: InvoicePayQuoteDto,
)

/**
 * The server's quote for paying a named invoice. Every figure is the server's; with [tipsOn] the payer picks one of
 * [tipChoices], [noTip] or a custom tip within [customTip] before Pay is allowed.
 */
@JsonClass(generateAdapter = true)
data class InvoicePayQuoteDto(
    val lines: List<MoneyLineDto> = emptyList(),
    @Json(name = "subtotal_cents") val subtotalCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "total_text") val totalText: String = "",
    @Json(name = "tips_on") val tipsOn: Boolean = false,
    @Json(name = "tip_choices") val tipChoices: List<InvoiceTipChoiceDto> = emptyList(),
    @Json(name = "no_tip") val noTip: InvoiceNoTipDto? = null,
    @Json(name = "custom_tip") val customTip: InvoiceCustomTipDto? = null,
    @Json(name = "tip_note") val tipNote: String? = null,
    /** "No fee is added. You pay $160.00." (money loop, Dec 3): shown under the total; null from an older server. */
    @Json(name = "no_fee_text") val noFeeText: String? = null,
    /** A mail coupon taken off this payment (Wave E): [lines] then carry the billed subtotal and a `coupon` line. */
    val coupon: InvoiceCouponDto? = null,
)

/** The coupon the server took off a quote, in its own words ("25% OFF", "-$7.00"). */
@JsonClass(generateAdapter = true)
data class InvoiceCouponDto(
    @Json(name = "redemption_id") val redemptionId: String? = null,
    val label: String = "",
    @Json(name = "discount_cents") val discountCents: Int = 0,
    @Json(name = "discount_text") val discountText: String = "",
)

/** One preset tip ("18%") with the total it makes. */
@JsonClass(generateAdapter = true)
data class InvoiceTipChoiceDto(
    val key: String,
    val label: String,
    @Json(name = "tip_cents") val tipCents: Int,
    @Json(name = "tip_text") val tipText: String = "",
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "total_text") val totalText: String = "",
)

@JsonClass(generateAdapter = true)
data class InvoiceNoTipDto(
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "total_text") val totalText: String = "",
)

/** The range a custom tip may take, in cents. */
@JsonClass(generateAdapter = true)
data class InvoiceCustomTipDto(
    @Json(name = "min_cents") val minCents: Int = 0,
    @Json(name = "max_cents") val maxCents: Int = 0,
)

/**
 * `POST /api/businesses/invoices/{id}/pay` response
 * (`backend/routes/businesses.js:4697`). Keys are snake_case here — unlike
 * `/api/payments/intent`, which answers camelCase.
 */
@JsonClass(generateAdapter = true)
data class PayInvoiceResponse(
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "payment_intent_id") val paymentIntentId: String? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
    /** The quote this payment was started for. */
    val quote: InvoicePayQuoteDto? = null,
)
