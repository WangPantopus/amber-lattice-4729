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
    /** `none` · `not_billed` · `billed` · `paid`. */
    @Json(name = "balance_state") val balanceState: String? = null,
    /** The balance's bill once it was sent: the customer pays it in the invoice screen. */
    @Json(name = "balance_invoice_id") val balanceInvoiceId: String? = null,
) {
    /** The bill the customer can pay now, or null. */
    val payableInvoiceId: String? get() = balanceInvoiceId?.takeIf { balanceState == "billed" && it.isNotBlank() }
}

/** What this team member may do with a booking; the server decides each. */
@JsonClass(generateAdapter = true)
data class BookingActionsDto(
    @Json(name = "collect_balance") val collectBalance: Boolean? = null,
)

/** `POST /api/public/booking/{manageToken}/confirm-payment`: the booking once its payment is in. */
@JsonClass(generateAdapter = true)
data class BookingPaymentConfirmedDto(
    val booking: PublicBookingRef,
    val paid: Boolean = false,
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

/** `POST /api/scheduling/my-bookings/{id}/manage`: what opens one's own booking, on any phone. */
@JsonClass(generateAdapter = true)
data class MyBookingTokenDto(
    val manageToken: String,
)
