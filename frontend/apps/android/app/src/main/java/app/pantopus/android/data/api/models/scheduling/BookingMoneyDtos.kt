package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// A booking's money (Wave C, December 8, 2026), as the server tells it to whoever is looking: the customer on their
// booking, the business on its own. Every amount comes as finished text; the app adds nothing up.

/** A booking's money, in one line and what it can open; absent when no money is involved. */
@JsonClass(generateAdapter = true)
data class BookingMoneyDto(
    /** "$60.00 deposit paid · $160.00 to pay after". */
    val text: String? = null,
    @Json(name = "balance_text") val balanceText: String? = null,
    /** On the customer's own booking while it waits to be paid for: what they pay now. */
    @Json(name = "pay_now_text") val payNowText: String? = null,
    /** What was taken and what went back, to tell how much of it cancelling gives; shown only as text. */
    @Json(name = "paid_cents") val paidCents: Int? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    @Json(name = "balance_cents") val balanceCents: Int? = null,
    /** `none` · `not_billed` · `billed` · `paid`. */
    @Json(name = "balance_state") val balanceState: String? = null,
    /** The balance's bill once it was sent: the customer pays it in the invoice screen. */
    @Json(name = "balance_invoice_id") val balanceInvoiceId: String? = null,
    /** Where a guest with no account pays a link. */
    @Json(name = "pay_url") val payUrl: String? = null,
) {
    /** The bill the customer can pay now (its invoice's id, or a guest's link), or null. */
    val payableBill: String?
        get() = balanceInvoiceId?.takeIf { balanceState == "billed" && it.isNotBlank() } ?: payUrl?.takeIf { it.isNotBlank() }
}

/** What this team member may do with a booking; the server decides each, and one it leaves out is a no. */
@JsonClass(generateAdapter = true)
data class BookingActionsDto(
    val approve: Boolean? = null,
    val decline: Boolean? = null,
    val reschedule: Boolean? = null,
    val reassign: Boolean? = null,
    val cancel: Boolean? = null,
    /** Once it has started, the job that marks visits done having done so or not. */
    @Json(name = "no_show") val noShow: Boolean? = null,
    @Json(name = "collect_balance") val collectBalance: Boolean? = null,
    /** The guest has no account to bill: they're sent a payment link instead. Never true with the other. */
    @Json(name = "pay_link") val payLink: Boolean? = null,
)

/** What the payment link for a guest's booking starts with. */
@JsonClass(generateAdapter = true)
data class BookingPayLinkDto(
    @Json(name = "booking_id") val bookingId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    /** "Deep clean, Dec 14": the line's words, which the payer reads. */
    val label: String? = null,
)

/** `POST /api/public/booking/{manageToken}/confirm-payment`: the booking once its payment is in. */
@JsonClass(generateAdapter = true)
data class BookingPaymentConfirmedDto(
    val booking: PublicBookingRef,
    val paid: Boolean = false,
)

/** `POST /api/public/booking/{manageToken}/pay`: the way to pay for a booking left unpaid; null when nothing is left to pay. */
@JsonClass(generateAdapter = true)
data class BookingPayDto(
    val clientSecret: String? = null,
)

/** Body for `POST /api/scheduling/bookings/{id}/collect-balance`. */
@JsonClass(generateAdapter = true)
data class CollectBalanceRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** The bill that was sent for what's left, and the booking's money after it. */
@JsonClass(generateAdapter = true)
data class CollectBalanceDto(
    @Json(name = "invoice_id") val invoiceId: String? = null,
    val money: BookingMoneyDto? = null,
)

/** The business a customer booked, for them to write to; absent for a person's or a home's booking. */
@JsonClass(generateAdapter = true)
data class BookedBusinessDto(
    val id: String? = null,
    val name: String? = null,
)

/** `POST /api/scheduling/my-bookings/{id}/manage`: what opens one's own booking, on any phone. */
@JsonClass(generateAdapter = true)
data class MyBookingTokenDto(
    val manageToken: String,
)
