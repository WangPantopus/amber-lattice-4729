@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.gigs

import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Phase 5 — gig detail & lifecycle DTOs: counter-offers, instant accept,
 * worker acknowledgement, no-show, moderation reports, and the owner
 * cancellation fee preview.
 */

/** Body for `POST /api/gigs/:gigId/bids/:bidId/counter` (`backend/routes/gigs.js:5097`). */
@JsonClass(generateAdapter = true)
data class CounterBidBody(
    val amount: Double,
    val message: String? = null,
    /** More of what the job includes, by its keys (`gig_scope`): a yes makes these part of the bid. */
    val include: List<String>? = null,
)

/**
 * Envelope shared by the bid lifecycle mutations: counter (`{ bid }`),
 * counter accept / decline (`{ bid }`), and reject (`{ message }`).
 */
@JsonClass(generateAdapter = true)
data class GigBidMutationResponse(
    val bid: GigBidDto? = null,
    val message: String? = null,
)

/**
 * Response from `POST /api/gigs/:gigId/instant-accept`
 * (`backend/routes/gigsV2.js:64`). Paid gigs initialise the poster's
 * payment up-front; `payment.clientSecret` is present when the backend
 * wants a PaymentSheet pass before work can start.
 */
@JsonClass(generateAdapter = true)
data class GigInstantAcceptResponse(
    val message: String? = null,
    val gig: GigDto? = null,
    val paymentRequired: Boolean? = null,
    val requiresPaymentSetup: Boolean? = null,
    /** The money is held on the poster's saved card already. */
    val paymentHeld: Boolean? = null,
    val isSetupIntent: Boolean? = null,
    val payment: GigBidAcceptResponse.PaymentPayload? = null,
    val publishableKey: String? = null,
    val ephemeralKey: String? = null,
    val customer: String? = null,
) {
    fun sheetParams(): PaymentIntentSheetParamsDto =
        PaymentIntentSheetParamsDto(
            clientSecret = payment?.clientSecret,
            paymentIntentId = payment?.paymentIntentId,
            customer = customer,
            ephemeralKey = ephemeralKey,
            publishableKey = publishableKey,
            isSetupIntent = isSetupIntent,
        )
}

/** The assignment and prior acknowledgement the helper saw, including explicit nulls. */
@JsonClass(generateAdapter = true)
data class WorkerAckAssignment(
    @Json(name = "accepted_at") val acceptedAt: String?,
    @Json(name = "worker_ack_status") val workerAckStatus: String?,
    @Json(name = "worker_ack_updated_at") val workerAckUpdatedAt: String?,
    @Json(name = "scheduled_start") val scheduledStart: String?,
)

/**
 * Body for `POST /api/gigs/:gigId/worker-ack`
 * (`backend/routes/gigs.js:5838`). `status` is `starting_now` or
 * `running_late`; `eta_minutes` (1..480) only applies to the latter.
 */
@JsonClass(generateAdapter = true)
data class WorkerAckBody(
    val status: String,
    @Json(name = "expected_assignment") val expectedAssignment: WorkerAckAssignment,
    @Json(name = "eta_minutes") val etaMinutes: Int? = null,
    val note: String? = null,
)

/** Response from the worker-ack endpoint. */
@JsonClass(generateAdapter = true)
data class WorkerAckResponse(
    val success: Boolean? = null,
    @Json(name = "worker_ack_status") val workerAckStatus: String? = null,
    @Json(name = "worker_ack_updated_at") val workerAckUpdatedAt: String? = null,
    val message: String? = null,
)

/**
 * Response from `GET /api/gigs/:gigId/no-show-check`
 * (`backend/routes/gigs.js:7720`). Gate for the "Report no-show"
 * affordance; the extra fields explain the verdict.
 */
@JsonClass(generateAdapter = true)
data class NoShowCheckResponse(
    @Json(name = "can_report") val canReport: Boolean? = null,
    val reason: String? = null,
    @Json(name = "expected_start") val expectedStart: String? = null,
    @Json(name = "can_report_after") val canReportAfter: String? = null,
    @Json(name = "minutes_overdue") val minutesOverdue: Int? = null,
    @Json(name = "hours_since_accept") val hoursSinceAccept: Int? = null,
    /** What a report leads to in this case, in the server's words. */
    val consequences: List<String>? = null,
)

/** `gig.ending`: one side suggests ending a started task, the other answers, and support decides when they don't agree. */
@JsonClass(generateAdapter = true)
data class GigEndingDto(
    /** none, goes_on, asked, with_support or agreed. */
    val state: String? = null,
    val line: String? = null,
    /** How it works, before somebody suggests it. */
    val rule: String? = null,
    val reasons: List<GigEndingReasonDto>? = null,
    /** What this reader can do: ask, agree, decline or withdraw. */
    val can: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class GigEndingReasonDto(val key: String, val label: String)

/** `gig.new_time`: the poster suggests a new time for a booked task; the old one stands until the helper says yes. */
@JsonClass(generateAdapter = true)
data class GigNewTimeDto(
    /** The open suggestion, for the answer. */
    val id: String? = null,
    /** none, asked, no or no_answer. */
    val state: String? = null,
    val mine: Boolean? = null,
    val line: String? = null,
    /** Before the poster sends one: what stands meanwhile, and what a later time means for the hold on their card. */
    val rule: String? = null,
    /** What this reader can do: suggest, withdraw, yes or no. */
    val can: List<String>? = null,
)

/** Body for `POST /api/gigs/:gigId/new-time`. */
@JsonClass(generateAdapter = true)
data class SuggestNewTimeBody(
    val start: String,
    val note: String? = null,
)

/** `gig.blocked`: whoever blocked the other side calls the task off, lets it go or suggests ending it. */
@JsonClass(generateAdapter = true)
data class GigBlockedDto(
    /** call_off, leave, end or open (it is being ended already). */
    val step: String? = null,
    val label: String? = null,
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class SuggestEndingBody(val reason: String, val note: String? = null)

@JsonClass(generateAdapter = true)
data class AnswerEndingBody(val answer: String)

@JsonClass(generateAdapter = true)
data class ReportProblemBody(val message: String)

/** `gig.support_cases`: the cases of a task as one of its two people may read them, in the server's words. */
@JsonClass(generateAdapter = true)
data class GigCasesDto(
    val items: List<GigCaseDto>? = null,
    @Json(name = "can_open") val canOpen: Boolean? = null,
) {
    /** One open case of their own at a time. */
    val takesAnother: Boolean get() = canOpen == true && items.orEmpty().none { it.mine == true && it.state == "open" }
}

@JsonClass(generateAdapter = true)
data class GigCaseDto(
    val id: String,
    /** "TC-1F2E-3D4C" */
    @Json(name = "case_no") val caseNo: String,
    val mine: Boolean? = null,
    @Json(name = "leg_text") val legText: String? = null,
    /** open or closed. */
    val state: String? = null,
    @Json(name = "state_text") val stateText: String? = null,
    /** By when support answers, or how it ended. */
    val line: String? = null,
    /** What they wrote, for whoever opened it alone. */
    val said: String? = null,
)

/** Body for `POST /api/gigs/:gigId/problem/case`. */
@JsonClass(generateAdapter = true)
data class OpenCaseBody(
    val message: String,
    /** The stop it is about: pickup or dropoff. */
    val leg: String? = null,
    @Json(name = "request_id") val requestId: String,
)

/** The case that is open now. */
@JsonClass(generateAdapter = true)
data class GigCaseOpenedResponse(
    @Json(name = "case") val now: GigCaseDto? = null,
)

/** What a step on a task answers: where it stands now. The page is read again after it. */
@JsonClass(generateAdapter = true)
data class GigStepResponse(val gig: GigStepDto? = null)

@JsonClass(generateAdapter = true)
data class GigStepDto(
    val id: String? = null,
    val status: String? = null,
    @Json(name = "user_id") val userId: String? = null,
    @Json(name = "accepted_by") val acceptedBy: String? = null,
    @Json(name = "accepted_at") val acceptedAt: String? = null,
)

/**
 * Body for `POST /api/gigs/:gigId/report-no-show`
 * (`backend/routes/gigs.js:7572`). Cancels the gig with a no-show
 * incident; `evidence_urls` are optional uploaded proof links.
 */
@JsonClass(generateAdapter = true)
data class ReportNoShowBody(
    val description: String? = null,
    @Json(name = "evidence_urls") val evidenceUrls: List<String>? = null,
)

/** Response from the report-no-show endpoint (`{ message, gig }`). */
@JsonClass(generateAdapter = true)
data class ReportNoShowResponse(
    val message: String? = null,
    val gig: GigDto? = null,
)

/**
 * Body for `POST /api/gigs/:gigId/report` (`backend/routes/gigs.js:3110`).
 * `reason` must be one of the [GigReportReason] wire values; `details`
 * is free text up to 1000 chars.
 */
@JsonClass(generateAdapter = true)
data class ReportGigBody(
    val reason: String,
    val details: String? = null,
)

/** Response from the gig report endpoint. */
@JsonClass(generateAdapter = true)
data class ReportGigResponse(
    val message: String? = null,
)

/** Allowed `reason` values for `reportGigSchema` (`backend/routes/gigs.js:690`). */
enum class GigReportReason(val wireValue: String, val label: String) {
    Spam("spam", "Spam or scam"),
    Harassment("harassment", "Harassment"),
    Inappropriate("inappropriate", "Inappropriate content"),
    Misinformation("misinformation", "Misinformation"),
    Safety("safety", "Safety concern"),
    Other("other", "Something else"),
}

/**
 * Envelope from `GET /api/gigs/:gigId/payment`
 * (`backend/routes/gigs.js:8440`). `payment == null` when no payment is
 * linked to the gig; `stateInfo` is the display descriptor for
 * `payment.payment_status` (`backend/stripe/paymentStateMachine.js:189`).
 */
@JsonClass(generateAdapter = true)
data class GigPaymentResponse(
    val payment: GigPaymentDto? = null,
    val stateInfo: GigPaymentStateInfo? = null,
)

/**
 * Poster/worker-visible subset of the `Payment` row. All `amount_*` /
 * `tip_amount` / `refunded_amount` fields are integer cents.
 */
@JsonClass(generateAdapter = true)
data class GigPaymentDto(
    val id: String? = null,
    @Json(name = "gig_id") val gigId: String? = null,
    @Json(name = "payer_id") val payerId: String? = null,
    @Json(name = "payee_id") val payeeId: String? = null,
    @Json(name = "captured_at") val capturedAt: String? = null,
    @Json(name = "payment_status") val paymentStatus: String? = null,
    @Json(name = "amount_total") val amountTotal: Int? = null,
    @Json(name = "amount_subtotal") val amountSubtotal: Int? = null,
    @Json(name = "amount_platform_fee") val amountPlatformFee: Int? = null,
    @Json(name = "amount_processing_fee") val amountProcessingFee: Int? = null,
    @Json(name = "amount_to_payee") val amountToPayee: Int? = null,
    /** Sum of successful tip payments, net of tip refunds (route-computed). */
    @Json(name = "tip_amount") val tipAmount: Int? = null,
    @Json(name = "refunded_amount") val refundedAmount: Int? = null,
    /** The payer's bank sent a refund back: what became of the money, in a sentence. */
    @Json(name = "refund_note") val refundNote: String? = null,
    val currency: String? = null,
    /** A poster-fault fee charged from the hold; `null` for every other state. */
    @Json(name = "gig_fee") val gigFee: GigPaymentFeeDto? = null,
    /** Until when the money is held, or that it isn't, for this reader. */
    @Json(name = "hold_note") val holdNote: String? = null,
    /** What the payer can do now: "renew" a hold that ends soon, hold the amount "again", or null. */
    @Json(name = "hold_again") val holdAgain: String? = null,
)

/** `gig_fee`: a no-show or late-cancel fee captured from the hold; the rest was released. */
@JsonClass(generateAdapter = true)
data class GigPaymentFeeDto(
    val kind: String,
    @Json(name = "fee_cents") val feeCents: Int,
    @Json(name = "released_cents") val releasedCents: Int,
    @Json(name = "worker_share_cents") val workerShareCents: Int,
)

/** `{ label, color, description }` from `getPaymentStateInfo`. */
@JsonClass(generateAdapter = true)
data class GigPaymentStateInfo(
    val label: String? = null,
    val color: String? = null,
    val description: String? = null,
)

/**
 * One row from `GET /api/gigs/:gigId/change-orders`
 * (`backend/routes/gigs.js:6640`). `amount_change` is dollars (positive =
 * increase, negative = decrease, applied to the gig price on approval);
 * `status` is `pending / approved / rejected / withdrawn`.
 */
@JsonClass(generateAdapter = true)
data class GigChangeOrderDto(
    val id: String,
    @Json(name = "gig_id") val gigId: String? = null,
    @Json(name = "requested_by") val requestedBy: String? = null,
    val type: String? = null,
    val description: String? = null,
    @Json(name = "amount_change") val amountChange: Double? = null,
    @Json(name = "time_change_minutes") val timeChangeMinutes: Int? = null,
    val status: String? = null,
    @Json(name = "reviewed_by") val reviewedBy: String? = null,
    @Json(name = "reviewed_at") val reviewedAt: String? = null,
    @Json(name = "rejection_reason") val rejectionReason: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    val requester: GigCreator? = null,
    val reviewer: GigCreator? = null,
) {
    val isPending: Boolean get() = status == "pending"
}

/** Envelope from `GET /api/gigs/:gigId/change-orders`. */
@JsonClass(generateAdapter = true)
data class GigChangeOrdersResponse(
    @Json(name = "change_orders") val changeOrders: List<GigChangeOrderDto> = emptyList(),
)

/**
 * Envelope from the change-order mutations (`{ change_order }`). Agreeing to a new price also answers [next], or 202
 * with [code] `HOLD_RELEASING` while the first amount is still being let go: ask again.
 */
@JsonClass(generateAdapter = true)
data class GigChangeOrderMutationResponse(
    @Json(name = "change_order") val changeOrder: GigChangeOrderDto? = null,
    val next: GigNewPriceNextDto? = null,
    val code: String? = null,
    val message: String? = null,
) {
    val isReleasing: Boolean get() = code == "HOLD_RELEASING"
}

/** What comes after a yes to a new price: the usual accept step for the helper's offer, waiting at that price. */
@JsonClass(generateAdapter = true)
data class GigNewPriceNextDto(
    val action: String? = null,
    @Json(name = "bid_id") val bidId: String? = null,
    val amount: Double? = null,
)

/**
 * Body for `POST /api/gigs/:gigId/change-orders`
 * (`backend/routes/gigs.js:6691`). `description` must be 5..2000 chars.
 */
@JsonClass(generateAdapter = true)
data class CreateChangeOrderBody(
    val type: String,
    val description: String,
    @Json(name = "amount_change") val amountChange: Double? = null,
    @Json(name = "time_change_minutes") val timeChangeMinutes: Int? = null,
)

/** Body for `POST .../change-orders/:orderId/reject` — optional reason (≤500 chars). */
@JsonClass(generateAdapter = true)
data class RejectChangeOrderBody(
    val reason: String? = null,
)

/** Valid change-order `type` values (`backend/routes/gigs.js:6698`). */
enum class GigChangeOrderType(val wireValue: String, val label: String) {
    PriceIncrease("price_increase", "Price increase"),
    PriceDecrease("price_decrease", "Price decrease"),
    ScopeAddition("scope_addition", "Add to the scope"),
    ScopeReduction("scope_reduction", "Reduce the scope"),
    TimelineExtension("timeline_extension", "More time"),
    Other("other", "Something else"),
    ;

    companion object {
        fun fromWire(value: String?): GigChangeOrderType? = entries.firstOrNull { it.wireValue == value }
    }
}

/**
 * Response from `GET /api/gigs/:gigId/cancellation-preview`
 * (`backend/routes/gigs.js:6354`). Mirrors `computeCancellationInfo`
 * (`backend/routes/gigs.js:569`) plus the policy descriptors.
 */
@JsonClass(generateAdapter = true)
data class CancellationPreviewResponse(
    val zone: Int? = null,
    @Json(name = "zone_label") val zoneLabel: String? = null,
    val fee: Double? = null,
    @Json(name = "fee_pct") val feePct: Double? = null,
    @Json(name = "in_grace") val inGrace: Boolean? = null,
    val policy: String? = null,
    @Json(name = "policy_label") val policyLabel: String? = null,
    @Json(name = "policy_description") val policyDescription: String? = null,
    @Json(name = "can_reschedule") val canReschedule: Boolean? = null,
)

/** One fact of a task ("Vehicle", "Van"), in the server's words. [helperOnly]: read by the poster and the helper they pick alone. */
@JsonClass(generateAdapter = true)
data class GigAnswerDto(
    val key: String = "",
    val label: String = "",
    val value: String = "",
    @Json(name = "helper_only") val helperOnly: Boolean = false,
)
