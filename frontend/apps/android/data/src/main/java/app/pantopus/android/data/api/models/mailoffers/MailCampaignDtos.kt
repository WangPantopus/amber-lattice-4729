package app.pantopus.android.data.api.models.mailoffers

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave E, the business's side: mail campaign drafts, reach, funding, the campaign's numbers and the staff scanner.
// Shapes follow `frontend/packages/api/src/endpoints/mailCampaigns.ts`, `mailCampaignMoney.ts` and `mailCoupons.ts`.
// Every amount and count is the server's; nothing here is worked out on the phone.

@JsonClass(generateAdapter = true)
data class CampaignOrderTargetDto(
    val type: String,
    val id: String? = null,
)

/** A coupon's offer as the composer sends it and the server saves it (`pill` comes back: "25% OFF"). */
@JsonClass(generateAdapter = true)
data class CampaignOfferDto(
    @Json(name = "discount_type") val discountType: String,
    /** A percentage (1 to 100) for `percentage`; cents for `fixed`. */
    @Json(name = "discount_value") val discountValue: Int? = null,
    @Json(name = "item_label") val itemLabel: String? = null,
    @Json(name = "min_purchase_cents") val minPurchaseCents: Int? = null,
    @Json(name = "redemption_mode") val redemptionMode: String? = null,
    @Json(name = "code_prefix") val codePrefix: String? = null,
    @Json(name = "order_target") val orderTarget: CampaignOrderTargetDto? = null,
    val pill: String? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignCreativeDto(
    val headline: String? = null,
    val subline: String? = null,
    val body: String? = null,
    @Json(name = "hero_image_url") val heroImageUrl: String? = null,
    val cta: CampaignCtaDto? = null,
    @Json(name = "fine_print") val finePrint: String? = null,
    val offer: CampaignOfferDto? = null,
)

/** A postcard's or a note's button. */
@JsonClass(generateAdapter = true)
data class CampaignCtaDto(
    val label: String = "",
    val url: String = "",
)

/** One checkout the composer can choose (`GET …/mail-campaigns/order-targets`), the counter first. */
@JsonClass(generateAdapter = true)
data class CampaignOrderTargetOptionDto(
    val type: String,
    /** Null for the counter; the catalog item's or the event type's id otherwise. */
    val id: String? = null,
    val label: String? = null,
    val detail: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    /** False for a counter that can't take payments yet; it can still be chosen. */
    val available: Boolean = true,
)

@JsonClass(generateAdapter = true)
data class CampaignOrderTargetsResponse(
    val targets: List<CampaignOrderTargetOptionDto> = emptyList(),
)

/** `POST /api/upload/mail-campaign-media/:businessId`: [url] goes in a draft's `creative.hero_image_url`. */
@JsonClass(generateAdapter = true)
data class CampaignPhotoDto(
    val url: String,
)

/** `composer` on a campaign: the composer's answers, to open it on that campaign again. */
@JsonClass(generateAdapter = true)
data class CampaignComposerDto(
    /** What the business wants from it, one of [ComposerGoalDto]'s keys. */
    val goal: String? = null,
    /** The item it is there to sell, and whether it pauses once that is sold out; null for none, and from an older server. */
    @Json(name = "sell_item_id") val sellItemId: String? = null,
    @Json(name = "pause_when_sold_out") val pauseWhenSoldOut: Boolean = false,
    /** The headline that item brought. */
    @Json(name = "item_headline") val itemHeadline: String? = null,
    val format: String = "coupon",
    @Json(name = "audience_mode") val audienceMode: String = "radius",
    @Json(name = "audience_segment") val audienceSegment: String = "all",
    /** Which of the business's locations the area is around; null leaves it to the server (the main one). */
    @Json(name = "business_location_id") val businessLocationId: String? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    val zipcodes: List<String> = emptyList(),
    @Json(name = "budget_total_cents") val budgetTotalCents: Int = 0,
    @Json(name = "deliver_on") val deliverOn: String? = null,
    @Json(name = "expires_in_days") val expiresInDays: Int? = null,
    @Json(name = "expires_on") val expiresOn: String? = null,
    val creative: CampaignCreativeDto = CampaignCreativeDto(),
    val offer: CampaignOfferDto? = null,
)

@JsonClass(generateAdapter = true)
data class MailCampaignDto(
    val id: String,
    val name: String = "",
    val status: String = "draft",
    val editable: Boolean = false,
    val format: String = "coupon",
    @Json(name = "audience_mode") val audienceMode: String = "radius",
    @Json(name = "audience_segment") val audienceSegment: String = "all",
    @Json(name = "business_location_id") val businessLocationId: String? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    val zipcodes: List<String> = emptyList(),
    @Json(name = "deliver_at") val deliverAt: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "budget_total_cents") val budgetTotalCents: Int = 0,
    @Json(name = "price_per_read_cents") val pricePerReadCents: Int = 0,
    @Json(name = "max_reads") val maxReads: Int = 0,
    @Json(name = "reach_estimate") val reachEstimate: Int? = null,
    @Json(name = "can_launch") val canLaunch: Boolean = false,
    val creative: CampaignCreativeDto = CampaignCreativeDto(),
    @Json(name = "delivered_count") val deliveredCount: Int = 0,
    /** Delivered to fewer than 10: the number is withheld, as on the results page. */
    @Json(name = "delivered_count_hidden") val deliveredCountHidden: Boolean = false,
    /** The composer's answers; null from a server that doesn't send them. */
    val composer: CampaignComposerDto? = null,
    /** Its line in the list, and only there; null for a draft and from an older server. */
    val results: CampaignLineDto? = null,
)

@JsonClass(generateAdapter = true)
data class MailCampaignResponse(
    val campaign: MailCampaignDto,
    /** After a free note was sent: who it goes to and how many notes are left in the window. */
    val recipients: Int? = null,
    @Json(name = "sends_left") val sendsLeft: Int? = null,
)

@JsonClass(generateAdapter = true)
data class MailCampaignsResponse(
    val campaigns: List<MailCampaignDto> = emptyList(),
    val total: Int = 0,
    /** The last 90 days; null while nothing arrived in them. */
    val card: MailSummaryCardDto? = null,
)

// ---- reach ----

@JsonClass(generateAdapter = true)
data class EstimateReachRequest(
    @Json(name = "audience_mode") val audienceMode: String,
    @Json(name = "business_location_id") val businessLocationId: String? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    val zipcodes: List<String>? = null,
    @Json(name = "audience_segment") val audienceSegment: String? = null,
    @Json(name = "budget_total_cents") val budgetTotalCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class ReachReadsDto(
    val low: Int = 0,
    val high: Int = 0,
)

@JsonClass(generateAdapter = true)
data class ReachPaperDto(
    @Json(name = "per_home_cents") val perHomeCents: Int = 0,
    @Json(name = "total_text") val totalText: String = "",
)

@JsonClass(generateAdapter = true)
data class ReachPantopusDto(
    @Json(name = "price_per_read_cents") val pricePerReadCents: Int = 0,
    /** What the audience costs if every home reads the piece. */
    @Json(name = "max_budget_cents") val maxBudgetCents: Int = 0,
    @Json(name = "max_budget_text") val maxBudgetText: String = "",
    /** The least a campaign to this area can be funded with; null from a server from before the area's own budgets. */
    @Json(name = "min_budget_cents") val minBudgetCents: Int? = null,
    /** The budgets to offer for this area, smallest first. */
    @Json(name = "budget_choices_cents") val budgetChoicesCents: List<Int> = emptyList(),
    @Json(name = "budget_cents") val budgetCents: Int = 0,
    @Json(name = "budget_reads") val budgetReads: Int = 0,
    @Json(name = "savings_pct") val savingsPct: Int = 0,
)

/**
 * The server's answer for an audience, k-anonymous: a neighborhood's homes rounded to the nearest ten, no number at
 * all under the floor ([belowFloor], with [message]), or a free note's own customers ([recipientsText]).
 */
@JsonClass(generateAdapter = true)
data class ReachEstimateDto(
    @Json(name = "audience_mode") val audienceMode: String = "radius",
    @Json(name = "below_floor") val belowFloor: Boolean = false,
    @Json(name = "can_launch") val canLaunch: Boolean = false,
    val floor: Int? = null,
    val reach: Int? = null,
    @Json(name = "reach_text") val reachText: String? = null,
    val message: String? = null,
    @Json(name = "estimated_reads") val estimatedReads: ReachReadsDto? = null,
    val usps: ReachPaperDto? = null,
    val pantopus: ReachPantopusDto? = null,
    val recipients: Int? = null,
    @Json(name = "recipients_text") val recipientsText: String? = null,
    @Json(name = "sends_left") val sendsLeft: Int? = null,
    @Json(name = "sends_per_window") val sendsPerWindow: Int? = null,
    @Json(name = "window_days") val windowDays: Int? = null,
)

@JsonClass(generateAdapter = true)
data class EstimateReachResponse(
    val estimate: ReachEstimateDto,
)

// ---- funding and lifecycle ----

@JsonClass(generateAdapter = true)
data class FundCampaignRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** The Stripe payment sheet for a campaign's prepaid budget. */
@JsonClass(generateAdapter = true)
data class CampaignFundingSheetDto(
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "payment_intent_id") val paymentIntentId: String? = null,
    @Json(name = "amount_text") val amountText: String = "",
    val reads: Int = 0,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignMoneyViewDto(
    val id: String,
    val status: String = "",
)

@JsonClass(generateAdapter = true)
data class CampaignFundingResultDto(
    val campaign: CampaignMoneyViewDto,
    /** `funded`, `processing` (a bank debit still clearing) or `unpaid`. */
    val funding: String = "unpaid",
    /** The content check: `passed`, `pending`, or `rejected` (refunded in full). */
    val review: String? = null,
    val refunded: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CampaignRefundDto(
    @Json(name = "estimated_text") val estimatedText: String = "",
    val after: String? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignLifecycleResultDto(
    val campaign: CampaignMoneyViewDto,
    val refund: CampaignRefundDto? = null,
)

// ---- the campaign's numbers ----

/** One aggregate count; withheld ([suppressed]) when fewer homes than the minimum are behind it. */
@JsonClass(generateAdapter = true)
data class CampaignCellDto(
    val count: Int? = null,
    val suppressed: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CampaignFunnelStepDto(
    val key: String,
    val label: String = "",
    val count: Int? = null,
    val suppressed: Boolean = false,
    @Json(name = "rate_of_delivered") val rateOfDelivered: Double? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignBudgetDto(
    @Json(name = "funded_cents") val fundedCents: Int = 0,
    @Json(name = "funded_text") val fundedText: String = "",
    @Json(name = "total_reads") val totalReads: Int = 0,
    @Json(name = "billed_reads") val billedReads: Int = 0,
    @Json(name = "released_reads") val releasedReads: Int = 0,
    @Json(name = "spent_cents") val spentCents: Int = 0,
    @Json(name = "spent_text") val spentText: String = "",
    @Json(name = "remaining_text") val remainingText: String = "",
    @Json(name = "refundable_cents") val refundableCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    @Json(name = "refund_pending_cents") val refundPendingCents: Int = 0,
    /** Kept from a campaign ended unused within the hour. */
    @Json(name = "cancellation_fee_cents") val cancellationFeeCents: Int = 0,
    /** Said in place of the line about the refund when the bank sent it back. */
    @Json(name = "refund_note") val refundNote: String? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignMetricsCampaignDto(
    val id: String,
    val name: String = "",
    val status: String = "",
    val format: String? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    @Json(name = "can_pause") val canPause: Boolean = false,
    @Json(name = "can_resume") val canResume: Boolean = false,
    @Json(name = "can_end") val canEnd: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CampaignRedeemedDto(
    val online: CampaignCellDto = CampaignCellDto(),
    @Json(name = "in_store") val inStore: CampaignCellDto = CampaignCellDto(),
)

@JsonClass(generateAdapter = true)
data class CampaignSalesDto(
    @Json(name = "attributed_text") val attributedText: String? = null,
    val roas: Double? = null,
    @Json(name = "cost_per_customer_cents") val costPerCustomerCents: Int? = null,
    /** True for mail with no coupon (a postcard, a note): it has no sales to show. */
    val suppressed: Boolean = false,
    /** Uses with no amount, money booked and not collected, refunds: ready to show; null when there is nothing to add. */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class CampaignPaperDto(
    @Json(name = "paper_cost_text") val paperCostText: String? = null,
    @Json(name = "saved_cents") val savedCents: Int? = null,
    @Json(name = "saved_text") val savedText: String? = null,
    val suppressed: Boolean = false,
)

/** `GET /mail-campaigns/:id/metrics`: aggregates only, never a home or a person. */
@JsonClass(generateAdapter = true)
data class CampaignMetricsDto(
    val campaign: CampaignMetricsCampaignDto,
    @Json(name = "k_anonymity_min") val kAnonymityMin: Int = 10,
    val funnel: List<CampaignFunnelStepDto> = emptyList(),
    val redeemed: CampaignRedeemedDto = CampaignRedeemedDto(),
    val sales: CampaignSalesDto = CampaignSalesDto(),
    val budget: CampaignBudgetDto? = null,
    @Json(name = "paper_comparison") val paperComparison: CampaignPaperDto = CampaignPaperDto(),
    /** The line under the numbers; null from an older server. */
    @Json(name = "privacy_note") val privacyNote: String? = null,
    /** The whole results page, written by the server; null for a draft, one not paid for yet, or an older server. */
    val page: CampaignResultsPageDto? = null,
)

// ---- the staff scanner ----

/** Exactly one of [qrPayload] (scanned) and [code] (typed). */
@JsonClass(generateAdapter = true)
data class CouponScanRequest(
    @Json(name = "qr_payload") val qrPayload: String? = null,
    val code: String? = null,
    @Json(name = "receipt_subtotal_cents") val receiptSubtotalCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class ScannedOfferDto(
    val name: String = "",
    @Json(name = "discount_label") val discountLabel: String? = null,
    /** `percentage`, `fixed`, `free_item` or `bogo`. */
    @Json(name = "discount_type") val discountType: String? = null,
    @Json(name = "min_purchase_text") val minPurchaseText: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/** The discount on the receipt subtotal the cashier typed: the amount, or why it doesn't apply ([text]). */
@JsonClass(generateAdapter = true)
data class ScannedDiscountDto(
    val ok: Boolean = false,
    @Json(name = "discount_text") val discountText: String? = null,
    @Json(name = "net_text") val netText: String? = null,
    val text: String? = null,
    val refusal: CouponRefusalDto? = null,
)

@JsonClass(generateAdapter = true)
data class ScannedCouponDto(
    @Json(name = "redemption_id") val redemptionId: String? = null,
    /** `valid`, `redeemed`, `expired`, `cancelled`, `in_checkout` or `online_only`. */
    val state: String = "",
    @Json(name = "state_text") val stateText: String = "",
    val offer: ScannedOfferDto = ScannedOfferDto(),
    @Json(name = "redeemed_at") val redeemedAt: String? = null,
    val discount: ScannedDiscountDto? = null,
    /** Why it can't be used, for any state but `valid`; null from an older server. */
    val refusal: CouponRefusalDto? = null,
    /** Up to three amounts to tap in place of typing: what this business usually sells for. */
    @Json(name = "usual_amounts_cents") val usualAmountsCents: List<Int> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class VerifyCouponResponse(
    val coupon: ScannedCouponDto,
)

@JsonClass(generateAdapter = true)
data class CouponRedeemedDto(
    val redeemed: Boolean = false,
    @Json(name = "redeemed_at") val redeemedAt: String? = null,
    @Json(name = "discount_text") val discountText: String? = null,
    /** "Redeemed · $6.12 off" */
    val headline: String = "",
    val offer: ScannedOfferDto = ScannedOfferDto(),
)
