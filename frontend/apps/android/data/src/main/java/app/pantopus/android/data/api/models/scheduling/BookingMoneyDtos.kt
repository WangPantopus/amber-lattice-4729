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
    /** What is left, in cents: sent back with the bill, so that no other sum is billed. */
    @Json(name = "balance_cents") val balanceCents: Int? = null,
    /** On the customer's own booking, only while they can pay to make it: what they pay now. */
    @Json(name = "pay_now_text") val payNowText: String? = null,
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
    /** Mark it done, once it has started. */
    val complete: Boolean? = null,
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
    /** A walk-in, whom no link can be sent to: the code is shown at the shop. */
    @Json(name = "at_shop") val atShop: Boolean = false,
)

/** `POST /api/public/booking/{manageToken}/confirm-payment`: the booking once its payment is in. */
@JsonClass(generateAdapter = true)
data class BookingPaymentConfirmedDto(
    val booking: PublicBookingRef,
    val paid: Boolean = false,
)

/** `POST /api/public/booking/{manageToken}/pay`: the way to pay for a booking left unpaid. */
@JsonClass(generateAdapter = true)
data class BookingPayDto(
    /** Null: it's paid already, or the card is held until the business says yes. After a declined card it can be a new one. */
    val clientSecret: String? = null,
)

/** Body for `POST /api/scheduling/bookings/{id}/collect-balance`. */
@JsonClass(generateAdapter = true)
data class CollectBalanceRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
    /** The sum the person was shown. When another one is left by now, the answer is 409 `BALANCE_CHANGED` and nothing is sent. */
    @Json(name = "expected_balance_cents") val expectedBalanceCents: Int? = null,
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
