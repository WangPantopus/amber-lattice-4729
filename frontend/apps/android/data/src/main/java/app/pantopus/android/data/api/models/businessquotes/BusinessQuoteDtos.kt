package app.pantopus.android.data.api.models.businessquotes

import app.pantopus.android.data.api.models.money.SenderQuoteDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi

// A business's quotes in chat (Wave C, December 8, 2026): the card, the quote sheet's price, sending, changing,
// withdrawing, accepting, declining and the final bill. Routes in `backend/routes/quotes.js`. Every amount, state and
// word is the server's; a missing or unknown value is drawn as less, never as a broken conversation. ("Quote" alone is
// Wave A's word for a price preview, hence `BusinessQuote…`.)

/** The business or the customer on a quote. */
@JsonClass(generateAdapter = true)
data class BusinessQuotePartyDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** What the viewer may do with a quote; the server decides each, and a button shows only when true. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteActionsDto(
    val accept: Boolean? = null,
    val decline: Boolean? = null,
    @Json(name = "pay_deposit") val payDeposit: Boolean? = null,
    val revise: Boolean? = null,
    val withdraw: Boolean? = null,
    val bill: Boolean? = null,
    val done: Boolean? = null,
    @Json(name = "add_to_calendar") val addToCalendar: Boolean? = null,
    val review: Boolean? = null,
    /** The business books the job's visit at a time it picks: never booked, or unscheduled (Wave C follow-up 1). */
    @Json(name = "book_visit") val bookVisit: Boolean? = null,
    /** The customer calls off a job whose visit was unscheduled. */
    @Json(name = "cancel_job") val cancelJob: Boolean? = null,
)

/**
 * A chat message's `quote`, or the `card` of `GET /api/quotes/{id}` and of every quote action's answer: the quote read
 * live for the viewer. Everything but the id may be missing.
 */
@JsonClass(generateAdapter = true)
data class BusinessQuoteCardDto(
    val id: String = "",
    /** `customer` · `business`. */
    @Json(name = "viewer_role") val viewerRole: String? = null,
    val business: BusinessQuotePartyDto? = null,
    val customer: BusinessQuotePartyDto? = null,
    val title: String? = null,
    /** What the other lines add ("plus Oven and fridge"). */
    @Json(name = "lines_text") val linesText: String? = null,
    @Json(name = "line_count") val lineCount: Int? = null,
    /** Where it came from, in words: a local request the business answered. */
    @Json(name = "source_text") val sourceText: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "total_text") val totalText: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    @Json(name = "balance_cents") val balanceCents: Int? = null,
    @Json(name = "balance_text") val balanceText: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    /** "Thu, Dec 10, 9:00 AM to 1:00 PM"; what the card shows. The start and length above only fill a calendar entry. */
    @Json(name = "when_text") val whenText: String? = null,
    @Json(name = "time_zone") val timeZone: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    /** `sent` · `accepted` · `declined` · `expired` · `withdrawn` · `replaced` · `done`; only the pill's colour reads it. */
    val state: String? = null,
    /** The state in words for this viewer ("New quote", "Accepted"). */
    val label: String? = null,
    /** "Good until Dec 22". */
    @Json(name = "detail_text") val detailText: String? = null,
    /** The Accept button's words ("Accept and pay $96.00 deposit"). */
    @Json(name = "accept_text") val acceptText: String? = null,
    /** The business's quiet button: "Withdraw" while it's sent, "Cancel job" once accepted and unpaid. */
    @Json(name = "withdraw_text") val withdrawText: String? = null,
    /** What calling the job off gives back, for its confirmation ("Priya gets $96.00 back."); null when nothing. */
    @Json(name = "cancel_text") val cancelText: String? = null,
    /** About the visit under [detailText]: an unscheduled one, with the day its deposit comes back by itself. */
    @Json(name = "visit_text") val visitText: String? = null,
    /** When Pantopus refunds the deposit and cancels the job if no new visit is booked; only while that clock runs. */
    @Json(name = "refund_deadline") val refundDeadline: String? = null,
    /** The customer's button words: "Cancel job & get refund" with a deposit held, "Cancel job" without. */
    @Json(name = "cancel_job_text") val cancelJobText: String? = null,
    /** The replaced quote's price, when it was different. */
    @Json(name = "previous_total_text") val previousTotalText: String? = null,
    /** `none` · `to_pay` · `paid` · `refunded`. */
    @Json(name = "deposit_state") val depositState: String? = null,
    /** `none` · `not_billed` · `billed` · `paid`. */
    @Json(name = "balance_state") val balanceState: String? = null,
    @Json(name = "balance_invoice_id") val balanceInvoiceId: String? = null,
    @Json(name = "replaced_by_message_id") val replacedByMessageId: String? = null,
    val actions: BusinessQuoteActionsDto? = null,
)

/** `GET /api/businesses/{id}/quotes`: a page of the business's quotes, newest first. */
@JsonClass(generateAdapter = true)
data class BusinessQuotesPageDto(
    val quotes: List<BusinessQuoteCardDto> = emptyList(),
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/** One of the customer's own quotes, and the message it came in. */
@JsonClass(generateAdapter = true)
data class MyBusinessQuoteDto(
    val id: String,
    val business: BusinessQuotePartyDto? = null,
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "message_id") val messageId: String? = null,
    @Json(name = "created_at") val createdAt: String,
)

/** `GET /api/quotes/mine`: a page of them. Every one has to be read: a quote left out would look like none was sent. */
@JsonClass(generateAdapter = true)
data class MyBusinessQuotesPageDto(
    val quotes: List<MyBusinessQuoteDto>,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/**
 * A chat message's `quote`, read on its own: a value that can't be read leaves the message's own line in the chat
 * instead of failing the page it came with.
 */
object BusinessQuoteCards {
    private val adapter by lazy { Moshi.Builder().build().adapter(BusinessQuoteCardDto::class.java) }

    fun parse(value: Any?): BusinessQuoteCardDto? {
        if (value == null) return null
        return runCatching { adapter.fromJsonValue(value) }.getOrNull()?.takeIf { it.id.isNotBlank() }
    }

    fun parseJson(json: String?): BusinessQuoteCardDto? {
        if (json == null) return null
        return runCatching { adapter.fromJson(json) }.getOrNull()?.takeIf { it.id.isNotBlank() }
    }
}

/** One line of a quote or a bill as the app sends it: the same shape as an invoice's. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteLineItem(
    val description: String,
    @Json(name = "amount_cents") val amountCents: Int,
    val quantity: Int = 1,
)

/** One line of a sent quote, with the server's text for its amount. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteLineDto(
    val description: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    val quantity: Int? = null,
    /** For one. */
    @Json(name = "amount_text") val amountText: String? = null,
    /** For all of them. */
    @Json(name = "total_text") val totalText: String? = null,
)

/** A row under the lines, in the server's words for this viewer and moment: "Total", "Deposit now", "Balance later". */
@JsonClass(generateAdapter = true)
data class BusinessQuoteRowDto(
    val key: String? = null,
    val label: String? = null,
    val text: String? = null,
)

/** `GET /api/quotes/{id}`: the card, every line and the rows under them. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteDetailDto(
    val card: BusinessQuoteCardDto,
    val lines: List<BusinessQuoteLineDto> = emptyList(),
    val rows: List<BusinessQuoteRowDto> = emptyList(),
    @Json(name = "tax_cents") val taxCents: Int? = null,
    val note: String? = null,
    /** What "Change quote" opens with; only for someone who may change it now. */
    val change: BusinessQuoteChangeDto? = null,
    /** Only ever told to the business. */
    @Json(name = "decline_reason") val declineReason: String? = null,
)

/** The part of a sent quote's own form that its card and lines don't say. A time or day that has passed is null. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteChangeDto(
    val title: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    /** `YYYY-MM-DD`. */
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "catalog_item_id") val catalogItemId: String? = null,
)

/** `{ card }`: a quote as it is after withdraw, done or decline. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteCardResponse(
    val card: BusinessQuoteCardDto,
)

/** Body for `POST /api/businesses/{id}/quotes/preview`. */
@JsonClass(generateAdapter = true)
data class BusinessQuotePreviewRequest(
    /** Null for a private quote request (Track A 2A): the business doesn't know the customer before it quotes. */
    @Json(name = "customer_user_id") val customerUserId: String?,
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
)

/** A deposit to send with one tap ("25%", "$80.00"). */
@JsonClass(generateAdapter = true)
data class BusinessQuoteDepositChoiceDto(
    val label: String? = null,
    val cents: Int? = null,
    val text: String? = null,
)

/** The quote sheet's money block: what the customer pays, what reaches the business. */
@JsonClass(generateAdapter = true)
data class BusinessQuotePreviewDto(
    val quote: SenderQuoteDto,
    /** Matters only with a deposit: a quote without one still sends. */
    @Json(name = "payouts_ready") val payoutsReady: Boolean = true,
    @Json(name = "payouts_text") val payoutsText: String? = null,
    /** Why the deposit asked for can't be sent as it is, to show under its field. */
    @Json(name = "deposit_error") val depositError: String? = null,
    @Json(name = "deposit_choices") val depositChoices: List<BusinessQuoteDepositChoiceDto> = emptyList(),
    /** The business's: "9:00 AM" in the sheet means 9:00 AM there. */
    @Json(name = "time_zone") val timeZone: String? = null,
    /** Who brought the customer of a local request, which decides the fee: it goes back with the quote. */
    @Json(name = "fee_basis") val feeBasis: String? = null,
)

/** Body for `POST /api/businesses/{id}/quotes`. */
@JsonClass(generateAdapter = true)
data class SendBusinessQuoteRequest(
    @Json(name = "customer_user_id") val customerUserId: String,
    val title: String? = null,
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    val note: String? = null,
    /** A day (`YYYY-MM-DD`): it lasts to the end of it where the business is. */
    @Json(name = "expires_at") val expiresAt: String? = null,
    /** The service it is for. */
    @Json(name = "catalog_item_id") val catalogItemId: String? = null,
    /** The quote this one takes the place of; the old card then says "Replaced". */
    @Json(name = "replaces_quote_id") val replacesQuoteId: String? = null,
    /** Kept across retries of one draft, so a lost reply never sends twice. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** `POST /api/businesses/{id}/quotes` → the card, as the business sees it, and where it was written. */
@JsonClass(generateAdapter = true)
data class SentBusinessQuoteDto(
    val card: BusinessQuoteCardDto,
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "message_id") val messageId: String? = null,
)

/** Body for `POST /api/businesses/{id}/quotes/{quoteId}/bill` and its `/preview`. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteBillRequest(
    @Json(name = "extra_lines") val extraLines: List<BusinessQuoteLineItem>? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "tips_on") val tipsOn: Boolean? = null,
    /** ISO date (`YYYY-MM-DD`). */
    @Json(name = "due_date") val dueDate: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** The final bill as it stands: its lines, total and what was already paid. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteBillPreviewBillDto(
    val lines: List<BusinessQuoteLineDto> = emptyList(),
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "tax_text") val taxText: String? = null,
    @Json(name = "total_text") val totalText: String? = null,
    @Json(name = "deposit_paid_cents") val depositPaidCents: Int? = null,
    @Json(name = "deposit_paid_text") val depositPaidText: String? = null,
    @Json(name = "tips_on") val tipsOn: Boolean? = null,
    @Json(name = "tips_available") val tipsAvailable: Boolean? = null,
)

/** `POST …/bill/preview`: the bill already filled in, and what reaches the business. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteBillPreviewDto(
    val bill: BusinessQuoteBillPreviewBillDto = BusinessQuoteBillPreviewBillDto(),
    val quote: SenderQuoteDto? = null,
    @Json(name = "payouts_ready") val payoutsReady: Boolean = true,
    @Json(name = "payouts_text") val payoutsText: String? = null,
)

/** `POST …/bill` → the quote as it is now, and the bill's invoice. */
@JsonClass(generateAdapter = true)
data class BusinessQuoteBillDto(
    val card: BusinessQuoteCardDto,
    @Json(name = "invoice_id") val invoiceId: String? = null,
)

/** Body for `POST /api/quotes/{id}/accept`: the total the customer saw. */
@JsonClass(generateAdapter = true)
data class AcceptBusinessQuoteRequest(
    @Json(name = "expected_total_cents") val expectedTotalCents: Int? = null,
)

/** The deposit to pay before the quote is accepted. */
@JsonClass(generateAdapter = true)
data class BusinessQuotePayDto(
    @Json(name = "invoice_id") val invoiceId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
)

/** `POST /api/quotes/{id}/accept` → the quote, and its deposit's invoice when one has to be paid first. */
@JsonClass(generateAdapter = true)
data class AcceptedBusinessQuoteDto(
    val card: BusinessQuoteCardDto,
    val pay: BusinessQuotePayDto? = null,
)

/**
 * Body for `POST …/quotes/{id}/withdraw`: the state the person saw. Without it the server never undoes an accept that got
 * in a moment before.
 */
@JsonClass(generateAdapter = true)
data class WithdrawBusinessQuoteRequest(
    @Json(name = "expected_state") val expectedState: String? = null,
)

/** Body for `POST …/quotes/{id}/visit`: the time the business picked; left out, the length is the quote's own. */
@JsonClass(generateAdapter = true)
data class BookQuoteVisitRequest(
    @Json(name = "start_at") val startAt: String,
    @Json(name = "client_request_id") val clientRequestId: String,
    @Json(name = "duration_min") val durationMin: Int? = null,
)

/** Body for `POST /api/quotes/{id}/decline`. */
@JsonClass(generateAdapter = true)
data class DeclineBusinessQuoteRequest(
    val reason: String? = null,
)

/** Body for `POST /api/businesses/{id}/inbox/start` from "Ask for a quote"; the service, when one was tapped. */
@JsonClass(generateAdapter = true)
data class AskForBusinessQuoteRequest(
    val subject: String? = null,
    @Json(name = "catalog_item_id") val catalogItemId: String? = null,
    /** Wave F: says this open is "Ask for a quote", so the business's Insights count a quote request. */
    val intent: String? = "quote",
    /** Wave F: where the person opened it from (allowlisted); their way in if they accept the quote. */
    val source: String? = null,
)

/** `POST …/inbox/start` → the chat, and words for its message box. Camel case, as the route has always answered. */
@JsonClass(generateAdapter = true)
data class AskForBusinessQuoteDto(
    val roomId: String,
    val existing: Boolean? = null,
    @Json(name = "draft_text") val draftText: String? = null,
)
