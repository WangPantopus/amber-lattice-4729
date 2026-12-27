package app.pantopus.android.data.api.models.dispatch

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Sub-Wave 2B (Track A): "Ways I Can Help", free favors and lending, paid individual help, the `dispatch` payment rail
// and Crew Days. Contract addendum, `ta-core` 2B.1–2B.10. Every key is optional; what is absent is not drawn. Nobody but
// the person themself ever reads their preferences, and a requester only ever learns a count of people (never under 3,
// "10+" above 10), never who.

/** One choice in a category list: the server's key and its words. */
@JsonClass(generateAdapter = true)
data class HelpCategoryDto(
    val key: String? = null,
    val label: String? = null,
)

/** The two fixed category lists (the regulated-trade block is the server's: anything else is refused). */
@JsonClass(generateAdapter = true)
data class HelpCategoryOptionsDto(
    val favors: List<HelpCategoryDto>? = null,
    val paid: List<HelpCategoryDto>? = null,
)

/** The least a helper would take for a category; private, and [text] is the server's ("$25.00 an hour"). */
@JsonClass(generateAdapter = true)
data class HelpRateDto(
    /** `hourly` or `flat`. */
    val kind: String? = null,
    val cents: Int? = null,
    val text: String? = null,
)

/** Free Local Favors & Lending ($0). */
@JsonClass(generateAdapter = true)
data class HelpFavorsDto(
    val enabled: Boolean? = null,
    val categories: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "monthly_cap") val monthlyCap: Int? = null,
    @Json(name = "month_count") val monthCount: Int? = null,
    @Json(name = "cap_reached") val capReached: Boolean? = null,
)

/** Paid Individual Help: exactly `{ available: false }` while its gate is off for the person (then nothing is drawn). */
@JsonClass(generateAdapter = true)
data class HelpPaidDto(
    val available: Boolean? = null,
    val enabled: Boolean? = null,
    val categories: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "monthly_cap") val monthlyCap: Int? = null,
    @Json(name = "month_count") val monthCount: Int? = null,
    @Json(name = "cap_reached") val capReached: Boolean? = null,
    @Json(name = "rate_guidance") val rateGuidance: Map<String, HelpRateDto>? = null,
    @Json(name = "can_enable") val canEnable: Boolean? = null,
    /** `phone`, `payouts`: what is missing before paid help can be turned on. */
    val needs: List<String>? = null,
)

/** "21:00" to "08:00", the person's own clock: pushes are held through them. */
@JsonClass(generateAdapter = true)
data class HelpQuietHoursDto(
    @Json(name = "start_local") val startLocal: String? = null,
    @Json(name = "end_local") val endLocal: String? = null,
)

/** When the person can help: days (0 = Sunday) and hours; none means any time. */
@JsonClass(generateAdapter = true)
data class HelpWindowDto(
    val days: List<Int>? = null,
    @Json(name = "start_local") val startLocal: String? = null,
    @Json(name = "end_local") val endLocal: String? = null,
)

/** `GET /api/dispatch/helper-preferences` (Spec §5.3): all off until the person turns something on. */
@JsonClass(generateAdapter = true)
data class HelperPreferenceDto(
    val paused: Boolean? = null,
    /** A verified resident and an adult; false: both sections read-only, with [needs]. */
    @Json(name = "can_help") val canHelp: Boolean? = null,
    /** `verified_home`, `adult`. */
    val needs: List<String>? = null,
    val favors: HelpFavorsDto? = null,
    val paid: HelpPaidDto? = null,
    @Json(name = "quiet_hours") val quietHours: HelpQuietHoursDto? = null,
    @Json(name = "availability_windows") val availabilityWindows: List<HelpWindowDto>? = null,
    @Json(name = "category_options") val categoryOptions: HelpCategoryOptionsDto? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class HelperPreferenceEnvelope(
    val preferences: HelperPreferenceDto? = null,
)

/** The favors part of a `PUT`: only the keys given change. */
@JsonClass(generateAdapter = true)
data class HelpFavorsPatch(
    val enabled: Boolean? = null,
    val categories: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "monthly_cap") val monthlyCap: Int? = null,
)

/** A rate as written: the kind and the cents. */
@JsonClass(generateAdapter = true)
data class HelpRatePatch(
    val kind: String,
    val cents: Int,
)

/** The paid part of a `PUT` (refused while paid help is off for the person). */
@JsonClass(generateAdapter = true)
data class HelpPaidPatch(
    val enabled: Boolean? = null,
    val categories: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "monthly_cap") val monthlyCap: Int? = null,
    @Json(name = "rate_guidance") val rateGuidance: Map<String, HelpRatePatch>? = null,
)

/** `PUT /api/dispatch/helper-preferences`: any subset; absent keys stay as they are. */
@JsonClass(generateAdapter = true)
data class HelperPreferencePatch(
    val paused: Boolean? = null,
    val favors: HelpFavorsPatch? = null,
    val paid: HelpPaidPatch? = null,
    @Json(name = "quiet_hours") val quietHours: HelpQuietHoursDto? = null,
    @Json(name = "availability_windows") val availabilityWindows: List<HelpWindowDto>? = null,
)

// ─── The rail ─────────────────────────────────────────────────────

/** What the existing Stripe payment sheet needs for a card hold (the same keys an invoice's pay answers). */
@JsonClass(generateAdapter = true)
data class PaymentSheetDto(
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "payment_intent_id") val paymentIntentId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
)

/** One payment of a dispatch on the `dispatch` rail, in the server's state words. */
@JsonClass(generateAdapter = true)
data class DispatchPaymentDto(
    /** `price`, `rent_fee` or `deposit`. */
    val role: String? = null,
    val state: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "captured_cents") val capturedCents: Int? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    /** The payer's bank sent a refund back: what became of the money, in a sentence. */
    @Json(name = "refund_note") val refundNote: String? = null,
    @Json(name = "hold_expires_at") val holdExpiresAt: String? = null,
    @Json(name = "payout_after") val payoutAfter: String? = null,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    @Json(name = "payee_gets_cents") val payeeGetsCents: Int? = null,
    @Json(name = "payee_gets_text") val payeeGetsText: String? = null,
    @Json(name = "paid_out") val paidOut: Boolean? = null,
)

/** The person helping, once they accepted: first name and last initial. */
@JsonClass(generateAdapter = true)
data class DispatchPersonDto(
    val id: String? = null,
    val name: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** A Crew Day this dispatch is part of: the shared window and the server's line; never the other homes. */
@JsonClass(generateAdapter = true)
data class CrewDayDto(
    @Json(name = "group_id") val groupId: String? = null,
    val window: DispatchWindowDto? = null,
    val text: String? = null,
    /** On the crew's own invite card: how many of the group's homes it holds. */
    @Json(name = "home_count") val homeCount: Int? = null,
    /** On a draft: the crew already coming near the person. */
    val business: DispatchBusinessRefDto? = null,
    /** While a moved day waits (`changed`): the home's spot is let go if it is not approved by then. */
    @Json(name = "approve_by") val approveBy: String? = null,
)

/** A range of what people nearby take, from at least 5 of them (never one person's rate). */
@JsonClass(generateAdapter = true)
data class PriceHintDto(
    @Json(name = "low_cents") val lowCents: Int? = null,
    @Json(name = "high_cents") val highCents: Int? = null,
    val text: String? = null,
)

/** `{ dispatch, pay }`: the route, approve and pay answers when a card hold is wanted first. */
@JsonClass(generateAdapter = true)
data class DispatchPayEnvelope(
    val dispatch: DispatchDto? = null,
    val pay: PaymentSheetDto? = null,
)

/** `GET /api/dispatch/crew-days/:groupId` (the crew only): its homes, each by the 2A address rule. */
@JsonClass(generateAdapter = true)
data class CrewDayHomeDto(
    @Json(name = "dispatch_id") val dispatchId: String? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    val status: String? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayDetailDto(
    @Json(name = "group_id") val groupId: String? = null,
    val window: DispatchWindowDto? = null,
    @Json(name = "category_label") val categoryLabel: String? = null,
    val homes: List<CrewDayHomeDto>? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayEnvelope(
    @Json(name = "crew_day") val crewDay: CrewDayDetailDto? = null,
)

/** `POST /api/dispatch/crew-days/:groupId/reschedule` (the crew): weather moves the day for every home. */
@JsonClass(generateAdapter = true)
data class CrewDayRescheduleRequest(
    @Json(name = "business_id") val businessId: String?,
    val window: DispatchWindowDto,
    val reason: String? = null,
)

/** `POST /api/dispatch/:id/refund`: the one who was paid gives it back (and the business acted for). */
@JsonClass(generateAdapter = true)
data class DispatchRefundRequest(
    @Json(name = "business_id") val businessId: String? = null,
)
