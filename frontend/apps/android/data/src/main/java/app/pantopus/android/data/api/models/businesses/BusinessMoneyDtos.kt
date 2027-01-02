package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Wave A, unified business money: the Money hub's switches, pay-links, the counter QR, payments and refunds, the
 * statement, the people a business knows, and the person's own "Businesses that know me". Routes live in
 * `backend/routes/businessMoney.js` and `backend/routes/myBusinesses.js`; the Retrofit interface is
 * [app.pantopus.android.data.api.services.BusinessMoneyApi].
 *
 * Every amount is integer cents, and most carry the server's own `*_text`. The app formats cents for display and
 * never adds, splits or limits money itself: totals, tips, fees and refund limits all come from the server.
 */

// ─── The hub's switches ───────────────────────────────────────────────

/** `GET api/businesses/{id}/money` — what this team member's Money screens may show. */
@JsonClass(generateAdapter = true)
data class BusinessMoneyHubDto(
    @Json(name = "can_view") val canView: Boolean = false,
    @Json(name = "can_manage") val canManage: Boolean = false,
    @Json(name = "can_see_customers") val canSeeCustomers: Boolean = false,
    /** May send quotes in the business's chats (Wave C); false from an older server. */
    @Json(name = "can_quote") val canQuote: Boolean = false,
    val switches: BusinessMoneySwitchesDto = BusinessMoneySwitchesDto(),
    @Json(name = "payouts_ready") val payoutsReady: Boolean = false,
    @Json(name = "verified_published") val verifiedPublished: Boolean = false,
    @Json(name = "counter_qr_url") val counterQrUrl: String? = null,
    /** What this business pays, and what founding gives (money loop, Dec 3); null from an older server. */
    @Json(name = "fee_rule") val feeRule: BusinessFeeRuleDto? = null,
) {
    /**
     * The Money hub is offered (the owner screen's "Money" row) only to someone who can see the money while at least
     * one of the business's Wave A switches is on: the web's `moneyHubOn`. Otherwise Invoices and Payments stay as
     * they were.
     */
    val hubOn: Boolean
        get() = canView && (switches.payLinks || switches.invoiceTips || switches.invoiceRefunds || switches.statement)

    /** The Statement section and the Overview's figures. */
    val showsStatement: Boolean get() = canView && switches.statement

    /** People you know needs the statement switch and `insights.view`. */
    val showsCustomers: Boolean get() = switches.statement && canSeeCustomers

    /** The payment detail reads need the statement or the refunds switch. */
    val showsPayments: Boolean get() = canView && (switches.statement || switches.invoiceRefunds)
}

/** The server's fee rule for a business: its own words for the rule today and for what founding gives. */
@JsonClass(generateAdapter = true)
data class BusinessFeeRuleDto(
    @Json(name = "own_pct") val ownPct: Double? = null,
    @Json(name = "pantopus_pct") val pantopusPct: Double? = null,
    @Json(name = "founding_year") val foundingYear: Boolean = false,
    val text: String? = null,
    /** "For their first year, founding businesses pay 0% on their own customers and at most 10% …". */
    @Json(name = "founding_text") val foundingText: String? = null,
)

/** The business's four Wave A switches, read for the business. */
@JsonClass(generateAdapter = true)
data class BusinessMoneySwitchesDto(
    @Json(name = "pay_links") val payLinks: Boolean = false,
    @Json(name = "invoice_tips") val invoiceTips: Boolean = false,
    @Json(name = "invoice_refunds") val invoiceRefunds: Boolean = false,
    val statement: Boolean = false,
)

// ─── Pay-links and the counter QR ─────────────────────────────────────

/** Body for `POST api/businesses/{id}/pay-links`. The total (subtotal + tax) must be $1.00 to $10,000.00. */
@JsonClass(generateAdapter = true)
data class CreatePayLinkRequest(
    @Json(name = "line_items") val lineItems: List<CreateBusinessInvoiceLineItem>,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "tips_on") val tipsOn: Boolean? = null,
    val memo: String? = null,
    /** ISO date (`YYYY-MM-DD`). */
    @Json(name = "due_date") val dueDate: String? = null,
    /** The staff's own note of who it is for; never shown publicly. */
    @Json(name = "customer_label") val customerLabel: String? = null,
    @Json(name = "recipient_email") val recipientEmail: String? = null,
    /** The booking this link is the bill of: one that already has a link answers with that one (Wave C). */
    @Json(name = "booking_id") val bookingId: String? = null,
    /** Kept across retries of one draft: a retry answers with the link the first attempt made. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** `POST api/businesses/{id}/pay-links` → `{ invoice, email }`. */
@JsonClass(generateAdapter = true)
data class CreatePayLinkResponse(
    val invoice: BusinessInvoiceDto,
    val email: PayLinkEmailDto? = null,
)

/** Whether the pay-link was emailed; [text] says why not, in words to show. */
@JsonClass(generateAdapter = true)
data class PayLinkEmailDto(
    val sent: Boolean = false,
    /** `opted_out` · `too_many` · `email_unavailable`. */
    val reason: String? = null,
    val text: String? = null,
)

/** `GET api/businesses/{id}/counter-qr`, and the answer of its PATCH (the same shape). */
@JsonClass(generateAdapter = true)
data class CounterQrDto(
    /** Null only if a PATCH answer leaves it out; the screen keeps the link it had. */
    val url: String? = null,
    @Json(name = "tips_on") val tipsOn: Boolean = false,
    @Json(name = "tips_available") val tipsAvailable: Boolean = false,
    val ready: Boolean = false,
    @Json(name = "not_ready_text") val notReadyText: String? = null,
)

/** Body of `PATCH api/businesses/{id}/counter-qr`. */
@JsonClass(generateAdapter = true)
data class CounterQrTipsDto(
    @Json(name = "tips_on") val tipsOn: Boolean,
)

// ─── Payments and refunds ─────────────────────────────────────────────

/** `GET api/businesses/{id}/payments` → `{ payments, next_before }`. */
@JsonClass(generateAdapter = true)
data class BusinessPaymentsResponse(
    val payments: List<BusinessPaymentDto> = emptyList(),
    @Json(name = "next_before") val nextBefore: String? = null,
)

/** `GET api/businesses/{id}/payments/{paymentId}` and the refund's answer carry `{ payment }`. */
@JsonClass(generateAdapter = true)
data class BusinessPaymentResponse(
    val payment: BusinessPaymentDto,
)

/**
 * One payment as the business sees it. The list answers the summary fields; the detail adds [lines], [payoutText],
 * [methodText], [tipNote] and [refundable].
 */
@JsonClass(generateAdapter = true)
data class BusinessPaymentDto(
    val id: String,
    /** `invoice` · `pay_link` · `counter_qr` · `booking` · `package` · `plan_spot` · `plan_bill` · `plan_tip`. */
    val kind: String = "",
    @Json(name = "kind_text") val kindText: String = "",
    val customer: BusinessPaymentCustomerDto? = null,
    /** `pantopus` · `own`. */
    @Json(name = "brought_by") val broughtBy: String? = null,
    @Json(name = "paid_cents") val paidCents: Int = 0,
    @Json(name = "paid_text") val paidText: String = "",
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    @Json(name = "yours_cents") val yoursCents: Int = 0,
    @Json(name = "yours_text") val yoursText: String = "",
    @Json(name = "payment_status") val paymentStatus: String? = null,
    /** `paid_out` · `on_its_way` · `disputed` · `refunded`. */
    val payout: String? = null,
    @Json(name = "captured_at") val capturedAt: String? = null,
    @Json(name = "invoice_id") val invoiceId: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
    /** Drawn in order; negative cents are deductions. */
    val lines: List<MoneyLineDto> = emptyList(),
    @Json(name = "payout_text") val payoutText: String? = null,
    @Json(name = "method_text") val methodText: String? = null,
    @Json(name = "receipt_mail_id") val receiptMailId: String? = null,
    @Json(name = "tip_note") val tipNote: String? = null,
    val refundable: RefundableDto? = null,
    /** "This was already my customer": null where there is nothing to ask and nothing was asked. */
    @Json(name = "fee_question") val feeQuestion: BusinessFeeQuestionDto? = null,
)

/** What the business can ask about a payment's fee, and its question with Pantopus's answer. Every word is the server's. */
@JsonClass(generateAdapter = true)
data class BusinessFeeQuestionDto(
    @Json(name = "can_ask") val canAsk: Boolean = false,
    /** The answer was no, and it can be asked once more in new words. */
    val again: Boolean = false,
    /** About what would come back. */
    @Json(name = "cents_text") val centsText: String? = null,
    val ways: List<BusinessFeeWayDto> = emptyList(),
    val question: BusinessFeeQuestionStateDto? = null,
)

/** How the business knew the customer. */
@JsonClass(generateAdapter = true)
data class BusinessFeeWayDto(
    val key: String,
    val text: String,
)

@JsonClass(generateAdapter = true)
data class BusinessFeeQuestionStateDto(
    /** "FC-1F2E-3D4C". */
    val number: String = "",
    /** `open` · `yes` · `no`. */
    val state: String = "open",
    val reason: String = "",
    val text: String = "",
    val answer: BusinessFeeAnswerDto? = null,
    /** The no to the question before this one. */
    val before: BusinessFeeAnswerDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessFeeAnswerDto(
    val note: String = "",
)

/** Body of `POST api/businesses/{id}/payments/{paymentId}/fee-question`. */
@JsonClass(generateAdapter = true)
data class BusinessFeeQuestionRequest(
    val reason: String,
    val way: String,
)

/** The payer, as a first name and last initial ("Dana L."). */
@JsonClass(generateAdapter = true)
data class BusinessPaymentCustomerDto(
    @Json(name = "user_id") val userId: String? = null,
    val name: String? = null,
)

/** One line of a payment or a quote: `{ key, label, cents, text }`. */
@JsonClass(generateAdapter = true)
data class MoneyLineDto(
    val key: String,
    val label: String,
    val cents: Int = 0,
    val text: String = "",
)

/** What can be refunded now, all decided by the server. */
@JsonClass(generateAdapter = true)
data class RefundableDto(
    @Json(name = "can_refund") val canRefund: Boolean = false,
    @Json(name = "can_partial") val canPartial: Boolean = false,
    @Json(name = "full_allowed") val fullAllowed: Boolean = false,
    @Json(name = "left_cents") val leftCents: Int = 0,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "max_partial_cents") val maxPartialCents: Int = 0,
    @Json(name = "closed_reason") val closedReason: String? = null,
    @Json(name = "closed_text") val closedText: String? = null,
    @Json(name = "package") val packageCredit: RefundablePackageDto? = null,
)

/** A package's sessions: how many it had, has left and used. */
@JsonClass(generateAdapter = true)
data class RefundablePackageDto(
    val total: Int = 0,
    val remaining: Int = 0,
    val used: Int = 0,
)

/**
 * Body for `POST api/businesses/{id}/payments/{paymentId}/refund`. [amountCents] null (left out of the JSON) refunds
 * all that is left. One [clientRequestId] per attempt, reused on retry: a retry is the same refund, never a second.
 */
@JsonClass(generateAdapter = true)
data class BusinessRefundRequest(
    @Json(name = "amount_cents") val amountCents: Int? = null,
    val reason: String = "requested_by_customer",
    val note: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
    /**
     * What the screen showed as already refunded. A new refund from a screen that no longer matches is refused with
     * 409 `REFUND_STATE_CHANGED` (a refund went through and its answer was lost), so it can't refund twice.
     */
    @Json(name = "expected_refunded_cents") val expectedRefundedCents: Int? = null,
)

// ─── The statement ────────────────────────────────────────────────────

/** `GET api/businesses/{id}/statement?month=YYYY-MM`. */
@JsonClass(generateAdapter = true)
data class BusinessStatementDto(
    /** `YYYY-MM`. */
    val month: String,
    @Json(name = "adds_up") val addsUp: Boolean = true,
    val headline: StatementHeadlineDto = StatementHeadlineDto(),
    val totals: StatementTotalsDto = StatementTotalsDto(),
    @Json(name = "by_channel") val byChannel: List<StatementChannelDto> = emptyList(),
    @Json(name = "new_from_pantopus") val newFromPantopus: List<StatementNewCustomerDto> = emptyList(),
    val payouts: List<StatementPayoutDto> = emptyList(),
    /** What the business paid Pantopus to send mail, in none of the totals. Null from an older server. */
    @Json(name = "marketing_spend") val mailSpend: StatementMailSpendDto? = null,
    /** "Yours" less the month's mail campaigns; may be negative. Null from an older server. */
    @Json(name = "net_after_marketing_cents") val netAfterMailCents: Int? = null,
    /** The month's orders gift cards paid for, in none of the totals: the cards were counted when they were sold. */
    @Json(name = "gift_card_orders") val giftCardOrders: StatementGiftCardOrdersDto? = null,
    /** Paid to the business directly and recorded by it: no fee, and in none of the totals. Null with none. */
    @Json(name = "recorded_by_you") val recordedByYou: StatementRecordedDto? = null,
    /** The month's money at each location; empty for a business that never had a second one. */
    @Json(name = "by_location") val byLocation: List<StatementLocationDto> = emptyList(),
    /** The month is over and its comparison can be asked for ([ClosedMonthDto]). */
    @Json(name = "closed_month_report") val closedMonthReport: Boolean = false,
    /** Fees that Pantopus corrected in the month, of sales of any month; in "Yours". */
    @Json(name = "fee_corrections") val feeCorrections: List<StatementFeeCorrectionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class StatementFeeCorrectionDto(
    /** `YYYY-MM-DD`. */
    val on: String = "",
    @Json(name = "sold_on") val soldOn: String = "",
    /** "An invoice". */
    val what: String = "",
    val cents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class StatementGiftCardOrdersDto(
    val orders: Int = 0,
    @Json(name = "paid_cents") val paidCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "tips_cents") val tipsCents: Int = 0,
)

/** The month's mail campaigns: those whose money moved in it. */
@JsonClass(generateAdapter = true)
data class StatementMailSpendDto(
    @Json(name = "net_cents") val netCents: Int = 0,
    val campaigns: List<StatementCampaignDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class StatementCampaignDto(
    @Json(name = "campaign_id") val id: String,
    val name: String? = null,
    @Json(name = "paid_cents") val paidCents: Int = 0,
    /** Unspent budget sent back to the business's card. */
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    /** A budget its bank took back; below zero when the bank returned one. */
    @Json(name = "disputed_cents") val disputedCents: Int = 0,
    @Json(name = "net_cents") val netCents: Int = 0,
    /** What the month's reads used, whenever their campaign was paid for. */
    @Json(name = "used_cents") val usedCents: Int = 0,
    val reads: Int = 0,
)

@JsonClass(generateAdapter = true)
data class StatementHeadlineDto(
    @Json(name = "pantopus_customers") val pantopusCustomers: Int = 0,
    @Json(name = "pantopus_new") val pantopusNew: Int = 0,
    @Json(name = "pantopus_fee_cents") val pantopusFeeCents: Int = 0,
    /** What Pantopus kept per customer it brought, from the server; null when it brought none. */
    @Json(name = "pantopus_fee_per_customer_cents") val pantopusFeePerCustomerCents: Int? = null,
    @Json(name = "own_fee_cents") val ownFeeCents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class StatementTotalsDto(
    val sales: Int = 0,
    val customers: Int = 0,
    @Json(name = "paid_cents") val paidCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    @Json(name = "pantopus_fee_cents") val pantopusFeeCents: Int = 0,
    @Json(name = "card_fee_cents") val cardFeeCents: Int = 0,
    /** Sales tax Pantopus collects and sends in: in [taxCents], not in [yoursCents]. */
    @Json(name = "tax_held_cents") val taxHeldCents: Int = 0,
    @Json(name = "yours_cents") val yoursCents: Int = 0,
    @Json(name = "paid_out_cents") val paidOutCents: Int = 0,
    @Json(name = "waiting_cents") val waitingCents: Int = 0,
    @Json(name = "disputed_held_cents") val disputedHeldCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "tips_cents") val tipsCents: Int = 0,
    @Json(name = "tip_card_fee_cents") val tipCardFeeCents: Int = 0,
    @Json(name = "deal_cents") val dealCents: Int = 0,
    /** What came back from corrected fees, in [yoursCents]. */
    @Json(name = "fee_corrected_cents") val feeCorrectedCents: Int = 0,
)

/** One row of "What you sold": what was sold and who brought the customer. */
@JsonClass(generateAdapter = true)
data class StatementChannelDto(
    val feature: String = "",
    val label: String = "",
    /** `pantopus` · `own`. */
    @Json(name = "brought_by") val broughtBy: String = "own",
    @Json(name = "rate_pct") val ratePct: Double? = null,
    val sales: Int = 0,
    @Json(name = "net_paid_cents") val netPaidCents: Int = 0,
    @Json(name = "pantopus_fee_cents") val pantopusFeeCents: Int = 0,
    @Json(name = "card_fee_cents") val cardFeeCents: Int = 0,
    @Json(name = "card_fee_included") val cardFeeIncluded: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class StatementNewCustomerDto(
    @Json(name = "first_name") val firstName: String? = null,
    val what: String? = null,
    /** `YYYY-MM-DD`. */
    val on: String? = null,
    @Json(name = "way_in") val wayIn: String? = null,
    @Json(name = "paid_cents") val paidCents: Int = 0,
    @Json(name = "fee_cents") val feeCents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class StatementPayoutDto(
    /** `YYYY-MM-DD`. */
    @Json(name = "sent_on") val sentOn: String? = null,
    val cents: Int = 0,
    val to: String? = null,
)

// ─── People you know ──────────────────────────────────────────────────

/** `GET api/businesses/{id}/customers` → `{ customers, next_cursor, counts }`. */
@JsonClass(generateAdapter = true)
data class BusinessCustomersResponse(
    val customers: List<BusinessCustomerDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
    val counts: BusinessCustomerCountsDto = BusinessCustomerCountsDto(),
    /** Wave F: the tags this business's team uses, most used first, for the quick chips; null from an older server. */
    @Json(name = "tags_used") val tagsUsed: List<String>? = null,
    /** Wave F: whether this person sees money (finance.view); null from an older server. */
    @Json(name = "can_view_finance") val canViewFinance: Boolean? = null,
    /** Wave F: whether this person may edit tags and the private note; null from a server that doesn't say. */
    @Json(name = "can_edit_notes") val canEditNotes: Boolean? = null,
)

/** A person the business knows: a first name, how they first found it and what they bought. */
@JsonClass(generateAdapter = true)
data class BusinessCustomerDto(
    @Json(name = "user_id") val userId: String,
    @Json(name = "first_name") val firstName: String? = null,
    /** `YYYY-MM`. */
    @Json(name = "first_met") val firstMet: String? = null,
    @Json(name = "first_feature") val firstFeature: String? = null,
    @Json(name = "way_in") val wayIn: String? = null,
    /** How they first found the business, in the server's words ("the task board", "your link"). */
    @Json(name = "way_text") val wayText: String? = null,
    /** `pantopus` · `own`. */
    @Json(name = "brought_by") val broughtBy: String? = null,
    @Json(name = "paid_count") val paidCount: Int = 0,
    /** Absent or null without `finance.view` (F-INV-4): no dollar figure is drawn then. */
    @Json(name = "paid_cents") val paidCents: Int? = null,
    @Json(name = "paid_text") val paidText: String? = null,
    /** `YYYY-MM-DD`. */
    @Json(name = "last_activity") val lastActivity: String? = null,
    @Json(name = "last_feature") val lastFeature: String? = null,
    @Json(name = "last_text") val lastText: String? = null,
    @Json(name = "can_invoice") val canInvoice: Boolean = false,
    /** Wave F: the team's private tags (at most five); wiped by the server when the person hides or a block exists. */
    val tags: List<String>? = null,
    /** Wave F: the team's private service note (at most 500 characters). Visible only to the business's team. */
    @Json(name = "private_note") val privateNote: String? = null,
    @Json(name = "note_updated_at") val noteUpdatedAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessCustomerCountsDto(
    val all: Int = 0,
    val new: Int = 0,
    val pantopus: Int = 0,
    val own: Int = 0,
    val repeat: Int = 0,
)

/** `GET api/businesses/{id}/customers/{userId}/history`. */
@JsonClass(generateAdapter = true)
data class BusinessCustomerHistoryResponse(
    val customer: BusinessCustomerDto,
    val history: List<BusinessCustomerHistoryItemDto> = emptyList(),
)

/** One dealing; a paid row opens its payment. */
@JsonClass(generateAdapter = true)
data class BusinessCustomerHistoryItemDto(
    val at: String? = null,
    val kind: String = "",
    val what: String = "",
    /** Absent or null without `finance.view` (F-INV-4). */
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "tip_cents") val tipCents: Int? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    /** `paid` · `refunded` · `open` · a booking status. */
    val status: String = "",
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "invoice_id") val invoiceId: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
    /** Wave F: a quote row's id and the chat it lives in. */
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "chat_room_id") val chatRoomId: String? = null,
)

// ─── Businesses that know me (the person's side) ──────────────────────

/** `GET api/users/me/businesses` → `{ businesses, note }`; 404 while the switch is off. */
@JsonClass(generateAdapter = true)
data class BusinessesThatKnowMeResponse(
    val businesses: List<BusinessThatKnowsMeDto> = emptyList(),
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessThatKnowsMeDto(
    @Json(name = "business_user_id") val businessUserId: String,
    @Json(name = "business_name") val businessName: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    /** `YYYY-MM`. */
    @Json(name = "first_met") val firstMet: String? = null,
    @Json(name = "paid_count") val paidCount: Int = 0,
    @Json(name = "hidden_at") val hiddenAt: String? = null,
    @Json(name = "knows_you_as") val knowsYouAs: String? = null,
)

/** `POST api/users/me/businesses/{businessUserId}/hide` → `{ hidden_at, text }` (idempotent). */
@JsonClass(generateAdapter = true)
data class HideFromBusinessResponse(
    @Json(name = "hidden_at") val hiddenAt: String? = null,
    val text: String? = null,
)
