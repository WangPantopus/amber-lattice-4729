package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * The payer's side of pay-links and the counter (`backend/routes/payLinks.js`). What the business does with them is in
 * [BusinessMoneyHubDto] and its neighbours.
 */

/** The business being paid, as its payment pages name it. A pay-link's page leaves its id out. */
@JsonClass(generateAdapter = true)
data class PayeeBusinessDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    val verified: Boolean = false,
    val place: String? = null,
)

/** Why this person can't pay here, in the server's words (`own_business`…). */
@JsonClass(generateAdapter = true)
data class CheckoutRefusalDto(
    val state: String? = null,
    val text: String? = null,
)

/** `GET /api/pay-links/b/:username`: the counter, and whether it takes payments now. */
@JsonClass(generateAdapter = true)
data class CounterPageDto(
    val business: PayeeBusinessDto,
    val open: Boolean = false,
    @Json(name = "min_cents") val minCents: Int = 0,
    @Json(name = "max_cents") val maxCents: Int = 0,
    @Json(name = "tips_on") val tipsOn: Boolean = false,
    /** Set when this person can't pay here (their own business). */
    val checkout: CheckoutRefusalDto? = null,
) {
    /** The counter is open, and to this person. */
    val takesPayment: Boolean get() = open && checkout == null
}

/** One line of what a pay-link asks for. */
@JsonClass(generateAdapter = true)
data class PayLinkItemDto(
    val description: String = "",
    val quantity: Int = 1,
    @Json(name = "amount_text") val amountText: String = "",
)

/** `GET /api/pay-links/:token`: what the link asks for, and whether this person can pay it now. */
@JsonClass(generateAdapter = true)
data class PayLinkPageDto(
    val business: PayeeBusinessDto,
    @Json(name = "line_items") val lineItems: List<PayLinkItemDto> = emptyList(),
    @Json(name = "total_text") val totalText: String = "",
    val memo: String? = null,
    /** `open` · `paid` · `void` · `unavailable`. */
    val status: String = "unavailable",
    /** The server's quote before any tip, while it can be paid. */
    val pay: InvoicePayQuoteDto? = null,
    /** `available`, or why it isn't for this person now (`held_by_someone_else`, `own_business`). */
    val checkout: CheckoutRefusalDto? = null,
    /** Set once this person has paid it. */
    @Json(name = "paid_screen") val paidScreen: PaidScreenDto? = null,
)

/** The green screen a payer shows the staff: what was paid, by whom and when, with its receipt lines. */
@JsonClass(generateAdapter = true)
data class PaidScreenDto(
    /** `paid`, or `refunded` once all of it went back. */
    val state: String = "paid",
    /** The payment's own id, for its receipt; null from an older server. */
    @Json(name = "invoice_id") val invoiceId: String? = null,
    @Json(name = "amount_text") val amountText: String = "",
    val payer: String? = null,
    @Json(name = "paid_text") val paidText: String? = null,
    @Json(name = "business_name") val businessName: String? = null,
    @Json(name = "method_text") val methodText: String? = null,
    val lines: List<MoneyLineDto> = emptyList(),
    @Json(name = "show_staff_text") val showStaffText: String? = null,
    val review: PaidReviewDto? = null,
    @Json(name = "refunded_text") val refundedText: String? = null,
    val problem: PaidProblemDto? = null,
    val reference: String? = null,
)

/** What the payer can do about a review of the business: [post] goes back with the stars. */
@JsonClass(generateAdapter = true)
data class PaidReviewDto(
    val eligible: Boolean = false,
    val post: Map<String, Any?>? = null,
    val prompt: String? = null,
    @Json(name = "detail_text") val detailText: String? = null,
    @Json(name = "paid_customer") val paidCustomer: Boolean = false,
    @Json(name = "already_reviewed") val alreadyReviewed: Boolean = false,
)

/** "Something's wrong with this payment": a chat with the business, its words already in the box. */
@JsonClass(generateAdapter = true)
data class PaidProblemDto(
    val text: String? = null,
    @Json(name = "business_user_id") val businessUserId: String? = null,
    val prefill: String? = null,
)

/** Body for pricing and paying a pay-link. */
@JsonClass(generateAdapter = true)
data class PayLinkTipRequest(
    @Json(name = "tip_cents") val tipCents: Int,
    @Json(name = "expected_total_cents") val expectedTotalCents: Int? = null,
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
)

/** `POST /api/pay-links/:token/confirm`. */
@JsonClass(generateAdapter = true)
data class PayLinkPaidResponse(
    @Json(name = "paid_screen") val paidScreen: PaidScreenDto,
)

/** Body for pricing and paying at the counter. The same [clientRequestId] answers the same payment, never a second one. */
@JsonClass(generateAdapter = true)
data class CounterPayRequest(
    @Json(name = "amount_cents") val amountCents: Int,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    val memo: String? = null,
    @Json(name = "expected_total_cents") val expectedTotalCents: Int? = null,
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** The payment sheet's secrets, and the invoice it pays. */
@JsonClass(generateAdapter = true)
data class CheckoutSheetDto(
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
    @Json(name = "invoice_id") val invoiceId: String? = null,
)
