package app.pantopus.android.data.api.models.money

import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.businesses.MoneyLineDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Money loop (December 3, 2026): the request card in a chat, "To pay", the sender's fee quote and money between two
// people. Shapes from the build's CONTRACT (`backend/routes/money.js`). Every amount, state and word is the server's.

/** Who asked or paid, on a card or a To pay row. A person goes by their chat name. */
@JsonClass(generateAdapter = true)
data class MoneyPartyDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    @Json(name = "is_business") val isBusiness: Boolean = false,
)

/** What the viewer may do with a card; the server decides each, and a button shows only when true. */
@JsonClass(generateAdapter = true)
data class MoneyCardActionsDto(
    val pay: Boolean = false,
    val decline: Boolean = false,
    val cancel: Boolean = false,
    val refund: Boolean = false,
) {
    /** At least one button shows. */
    val any: Boolean get() = listOf(pay, decline, cancel, refund).any { it }
}

/**
 * A chat message's `money_request`, or `GET /api/money/cards/{invoiceId}`'s `card`: an invoice from a business, a
 * person's request, or a person's payment, read live for the viewer.
 */
@JsonClass(generateAdapter = true)
data class MoneyCardDto(
    @Json(name = "invoice_id") val invoiceId: String,
    /** `invoice` (a business sent it) · `request` (a person asked) · `payment` (a person paid). */
    val kind: String = "invoice",
    /** `payer` · `sender` · `other`. */
    @Json(name = "viewer_role") val viewerRole: String = "other",
    val from: MoneyPartyDto? = null,
    val to: MoneyPartyDto? = null,
    @Json(name = "what_for") val whatFor: String? = null,
    @Json(name = "amount_cents") val amountCents: Int = 0,
    @Json(name = "amount_text") val amountText: String = "",
    /** `to_pay` · `paid` · `cancelled` · `declined` · `refunded` · `partly_refunded`. */
    val state: String = "to_pay",
    /** The state in words for this viewer ("To pay", "Not paid yet", "Paid", …). */
    val label: String = "",
    @Json(name = "paid_at") val paidAt: String? = null,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    /** The payer's bank sent a refund back: what became of the money, in a sentence. */
    @Json(name = "refund_note") val refundNote: String? = null,
    val actions: MoneyCardActionsDto = MoneyCardActionsDto(),
    /** The person paid, on their newest payment, once people have paid them twice and they own no business. */
    @Json(name = "offer_business") val offerBusiness: Boolean = false,
)

/** `GET /api/money/cards/{invoiceId}` and the decline, cancel and refund answers: `{ card }`. */
@JsonClass(generateAdapter = true)
data class MoneyCardResponse(
    val card: MoneyCardDto,
)

/** `GET /api/money/to-pay` → `{ count }`: what the signed-in person owes now. */
@JsonClass(generateAdapter = true)
data class MoneyToPayCountDto(
    val count: Int = 0,
)

/**
 * The sender's quote (a business's invoice, or a person's request): what the payer pays, what Pantopus keeps and why,
 * the card fee and what reaches the sender, drawn as [lines] in order, then [payoutText].
 */
@JsonClass(generateAdapter = true)
data class SenderQuoteDto(
    @Json(name = "customer_pays_cents") val customerPaysCents: Int = 0,
    @Json(name = "customer_pays_text") val customerPaysText: String = "",
    @Json(name = "fee_basis") val feeBasis: String? = null,
    @Json(name = "fee_pct") val feePct: Double? = null,
    @Json(name = "fee_reason") val feeReason: String? = null,
    @Json(name = "pantopus_fee_cents") val pantopusFeeCents: Int = 0,
    @Json(name = "pantopus_fee_text") val pantopusFeeText: String = "",
    @Json(name = "card_fee_cents") val cardFeeCents: Int = 0,
    @Json(name = "card_fee_text") val cardFeeText: String = "",
    @Json(name = "card_fee_note") val cardFeeNote: String? = null,
    @Json(name = "you_get_cents") val youGetCents: Int = 0,
    @Json(name = "you_get_text") val youGetText: String = "",
    @Json(name = "payout_text") val payoutText: String? = null,
    val lines: List<MoneyLineDto> = emptyList(),
    @Json(name = "payouts_ready") val payoutsReady: Boolean = true,
    @Json(name = "payouts_text") val payoutsText: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
)

/** `{ quote }` from `POST /api/businesses/{id}/invoices/quote` and `POST /api/money/requests/quote`. */
@JsonClass(generateAdapter = true)
data class SenderQuoteResponse(
    val quote: SenderQuoteDto,
)

/** One line item as the business quote takes it. */
@JsonClass(generateAdapter = true)
data class SenderQuoteLineItem(
    val description: String,
    @Json(name = "amount_cents") val amountCents: Int,
    val quantity: Int,
)

/** Body for `POST /api/businesses/{businessId}/invoices/quote`. */
@JsonClass(generateAdapter = true)
data class BusinessInvoiceQuoteRequest(
    @Json(name = "recipient_user_id") val recipientUserId: String?,
    @Json(name = "line_items") val lineItems: List<SenderQuoteLineItem>,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "gig_id") val gigId: String? = null,
    /** A booking balance keeps the deposit terms even on a payment link. */
    @Json(name = "pay_link") val payLink: Boolean = false,
    @Json(name = "booking_id") val bookingId: String? = null,
)

/** Body for `POST /api/money/requests/quote`. */
@JsonClass(generateAdapter = true)
data class PersonRequestQuoteRequest(
    @Json(name = "amount_cents") val amountCents: Int,
)

/** A refusal the apps show as words with the action still there (`PAYOUTS_NOT_READY`, `THEY_CANNOT_RECEIVE`). */
@JsonClass(generateAdapter = true)
data class MoneyBlockDto(
    val code: String? = null,
    val error: String? = null,
    @Json(name = "setup_path") val setupPath: String? = null,
)

@JsonClass(generateAdapter = true)
data class MoneyPeopleMeDto(
    @Json(name = "payouts_ready") val payoutsReady: Boolean = false,
    @Json(name = "adult_confirmed") val adultConfirmed: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class MoneyPeopleThemDto(
    val id: String? = null,
    val name: String? = null,
    @Json(name = "can_receive") val canReceive: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class MoneyPeopleLimitsDto(
    @Json(name = "min_cents") val minCents: Int = 100,
    @Json(name = "max_cents") val maxCents: Int = 200_000,
    @Json(name = "what_for_min") val whatForMin: Int = 3,
    @Json(name = "what_for_max") val whatForMax: Int = 140,
)

/** `GET /api/money/people/{userId}`: what a one-to-one chat between two people may offer. */
@JsonClass(generateAdapter = true)
data class MoneyPeopleDto(
    @Json(name = "can_request") val canRequest: Boolean = false,
    @Json(name = "can_pay") val canPay: Boolean = false,
    @Json(name = "request_blocked") val requestBlocked: MoneyBlockDto? = null,
    @Json(name = "pay_blocked") val payBlocked: MoneyBlockDto? = null,
    val me: MoneyPeopleMeDto = MoneyPeopleMeDto(),
    val them: MoneyPeopleThemDto = MoneyPeopleThemDto(),
    val limits: MoneyPeopleLimitsDto = MoneyPeopleLimitsDto(),
)

/** Body for `POST /api/money/requests` (I ask you) and `POST /api/money/pay` (I pay you). */
@JsonClass(generateAdapter = true)
data class PersonMoneyRequest(
    @Json(name = "to_user_id") val toUserId: String,
    @Json(name = "amount_cents") val amountCents: Int,
    @Json(name = "what_for") val whatFor: String,
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** `POST /api/money/requests` → the new request and its card (sender's view). */
@JsonClass(generateAdapter = true)
data class PersonRequestCreatedDto(
    @Json(name = "invoice_id") val invoiceId: String,
    val card: MoneyCardDto? = null,
    @Json(name = "room_id") val roomId: String? = null,
)

/** `POST /api/money/pay`: the same payment sheet as paying an invoice, plus the invoice it made. */
@JsonClass(generateAdapter = true)
data class PersonPayDto(
    @Json(name = "invoice_id") val invoiceId: String,
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "payment_intent_id") val paymentIntentId: String? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
    val quote: InvoicePayQuoteDto? = null,
)

/** Body for `POST /api/money/requests/{id}/refund`. */
@JsonClass(generateAdapter = true)
data class PersonRefundRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** `POST /api/money/adult-confirm` → `{ adult_confirmed }`. */
@JsonClass(generateAdapter = true)
data class AdultConfirmDto(
    @Json(name = "adult_confirmed") val adultConfirmed: Boolean = false,
)
