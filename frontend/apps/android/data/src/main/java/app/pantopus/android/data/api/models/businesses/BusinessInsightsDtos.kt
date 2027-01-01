package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Wave F — Business Insights v2 (`GET /api/businesses/:businessId/insights`, spec §4.4), Local Verified-Home Potential
 * (§4.3), the public-events beacon (§4.1) and the private CRM tags and note (§4.2). Every field is nullable or has a
 * default, so an older server and the `business_insights_v2`-off shape decode cleanly, and a section the server
 * returned as null (it failed or timed out) simply isn't drawn.
 *
 * The numbers are the server's: the app formats them and never derives a conversion rate, a trend or a raw home count.
 */

/** Which parts of the business's world are switched on, and whether this person may see money. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsCapabilitiesDto(
    @Json(name = "can_view_finance") val canViewFinance: Boolean = false,
    @Json(name = "business_map_on") val businessMapOn: Boolean = false,
    @Json(name = "business_moments_on") val businessMomentsOn: Boolean = false,
    @Json(name = "business_pulse_replies_on") val businessPulseRepliesOn: Boolean = false,
    @Json(name = "public_scheduling_on") val publicSchedulingOn: Boolean = false,
    @Json(name = "mail_campaigns_on") val mailCampaignsOn: Boolean = false,
)

/** One server calendar day of the views chart; `date` is `YYYY-MM-DD`, drawn as given. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsDayDto(
    val date: String = "",
    val count: Int = 0,
)

/** Where page views came from: the allowlisted source key, the server's label and the count. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsSourceDto(
    val source: String = "",
    val label: String? = null,
    val count: Int = 0,
)

/** Three independent counts for the window — not a nested funnel, so no step-to-step percentages. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsFunnelDto(
    @Json(name = "map_card_opens") val mapCardOpens: Int? = null,
    @Json(name = "profile_views") val profileViews: Int? = null,
    @Json(name = "action_taps") val actionTaps: BusinessInsightsActionTapsDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsActionTapsDto(
    val total: Int = 0,
    val trend: Int? = null,
    val call: Int = 0,
    val directions: Int = 0,
    val website: Int = 0,
    val message: Int = 0,
    val quote: Int = 0,
    val book: Int = 0,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsPresenceDto(
    val moments: BusinessInsightsMomentsDto? = null,
    @Json(name = "pulse_replies") val pulseReplies: BusinessInsightsPulseRepliesDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsMomentsDto(
    @Json(name = "posted_count") val postedCount: Int = 0,
    @Json(name = "live_now_count") val liveNowCount: Int = 0,
    @Json(name = "total_views") val totalViews: Int = 0,
    @Json(name = "action_taps") val actionTaps: Int = 0,
    @Json(name = "top_moment") val topMoment: BusinessInsightsTopMomentDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsTopMomentDto(
    val id: String? = null,
    val caption: String? = null,
    val views: Int = 0,
    @Json(name = "action_taps") val actionTaps: Int = 0,
    @Json(name = "action_label") val actionLabel: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsPulseRepliesDto(
    @Json(name = "replies_sent") val repliesSent: Int = 0,
    @Json(name = "helpful_count") val helpfulCount: Int = 0,
    @Json(name = "unsolicited_quota") val unsolicitedQuota: BusinessInsightsQuotaDto? = null,
    @Json(name = "matched_asks_open") val matchedAsksOpen: Int = 0,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsQuotaDto(
    val used: Int = 0,
    val limit: Int = 0,
    val remaining: Int = 0,
)

/** Quotes and bookings (Wave C). Rates and the median are the server's; null when there is nothing to divide. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsServicesDto(
    @Json(name = "quote_requests") val quoteRequests: Int = 0,
    @Json(name = "quotes_sent") val quotesSent: Int = 0,
    @Json(name = "quotes_accepted") val quotesAccepted: Int = 0,
    @Json(name = "quote_acceptance_rate") val quoteAcceptanceRate: Int? = null,
    @Json(name = "median_response_minutes") val medianResponseMinutes: Int? = null,
    @Json(name = "bookings_completed") val bookingsCompleted: Int = 0,
    @Json(name = "bookings_cancelled") val bookingsCancelled: Int = 0,
    /** Wave D: pickup orders finished, and the share of orders it accepted; null from an older server, or with none. */
    @Json(name = "orders_completed") val ordersCompleted: Int? = null,
    @Json(name = "order_acceptance_rate") val orderAcceptanceRate: Int? = null,
)

/**
 * Customers: [total] is all-time; [newInPeriod] and [trend] are for the window. [repeatRate] is
 * repeat ÷ paying customers (a share of paying customers, never of all customers), from the server.
 */
@JsonClass(generateAdapter = true)
data class BusinessInsightsCustomersDto(
    val total: Int = 0,
    @Json(name = "new_in_period") val newInPeriod: Int = 0,
    val trend: Int? = null,
    @Json(name = "paid_customers") val paidCustomers: Int = 0,
    @Json(name = "repeat_customers") val repeatCustomers: Int = 0,
    @Json(name = "repeat_rate") val repeatRate: Int? = null,
    @Json(name = "by_source") val bySource: BusinessInsightsCustomerSourcesDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsCustomerSourcesDto(
    val pantopus: Int = 0,
    val own: Int = 0,
)

/** Revenue for the window, in integer cents (`businessStatement.js`'s math, so it reconciles with the statement). */
@JsonClass(generateAdapter = true)
data class BusinessInsightsRevenueDto(
    @Json(name = "gross_cents") val grossCents: Long = 0,
    @Json(name = "net_cents") val netCents: Long = 0,
    @Json(name = "refunded_cents") val refundedCents: Long = 0,
    /** Pantopus fee + card fee; net = gross − refunded − fees (the statement's "Yours"). */
    @Json(name = "fees_cents") val feesCents: Long? = null,
    @Json(name = "tips_cents") val tipsCents: Long = 0,
    @Json(name = "paid_transactions") val paidTransactions: Int = 0,
    @Json(name = "avg_order_cents") val avgOrderCents: Long? = null,
    val trend: Int? = null,
    @Json(name = "by_basis") val byBasis: BusinessInsightsRevenueBasisDto? = null,
    /** Everything customers paid, at pickup too; [salesCount] also counts orders a gift card paid for. Null from an older server. */
    @Json(name = "sales_cents") val salesCents: Long? = null,
    @Json(name = "sales_count") val salesCount: Int? = null,
    @Json(name = "sales_trend") val salesTrend: Int? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessInsightsRevenueBasisDto(
    @Json(name = "pantopus_cents") val pantopusCents: Long = 0,
    @Json(name = "own_cents") val ownCents: Long = 0,
)

/**
 * Local Verified-Home Potential (§4.3, F-INV-3): only banded, k-anonymous [BusinessLocalPotentialRadiusDto.display]
 * strings are shown. `count_floor` is decoded for completeness but never printed.
 */
@JsonClass(generateAdapter = true)
data class BusinessLocalPotentialDto(
    @Json(name = "is_home_based") val isHomeBased: Boolean = false,
    @Json(name = "default_radius_miles") val defaultRadiusMiles: Int? = null,
    val radii: List<BusinessLocalPotentialRadiusDto> = emptyList(),
    @Json(name = "category_demand_30d") val categoryDemand30d: BusinessLocalDemandDto? = null,
    @Json(name = "mail_cta") val mailCta: BusinessMailCtaDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessLocalPotentialRadiusDto(
    @Json(name = "radius_miles") val radiusMiles: Int = 0,
    /** `forming` (below k) · `ready`. */
    val tier: String? = null,
    @Json(name = "count_floor") val countFloor: Int? = null,
    val display: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessLocalDemandDto(
    /** `none` · `few` · `active`. */
    val tier: String? = null,
    val count: Int? = null,
    val display: String? = null,
)

/** The Wave E Digital Mailbox bridge: "Coming soon" while [available] is false. */
@JsonClass(generateAdapter = true)
data class BusinessMailCtaDto(
    val available: Boolean = false,
    val headline: String? = null,
    val subcopy: String? = null,
)

/** `GET /:businessId/local-potential` → `{ local_potential }` (the same object as the insights section). */
@JsonClass(generateAdapter = true)
data class BusinessLocalPotentialResponse(
    @Json(name = "local_potential") val localPotential: BusinessLocalPotentialDto? = null,
)

/** What is waiting on the business right now (not windowed). */
@JsonClass(generateAdapter = true)
data class BusinessActionQueueDto(
    @Json(name = "unread_messages") val unreadMessages: Int = 0,
    @Json(name = "pending_quotes") val pendingQuotes: Int = 0,
    @Json(name = "matched_pulse_asks") val matchedPulseAsks: Int = 0,
    @Json(name = "unreplied_reviews") val unrepliedReviews: Int = 0,
    @Json(name = "live_moments") val liveMoments: Int = 0,
    /** Wave D: orders waiting to be accepted; absent from an older server. */
    @Json(name = "pending_orders") val pendingOrders: Int? = null,
) {
    /** Only something that waits on the business draws the strip; a live Moment isn't a chore. */
    val hasPending: Boolean
        get() = unreadMessages > 0 || pendingQuotes > 0 || matchedPulseAsks > 0 || unrepliedReviews > 0 || (pendingOrders ?: 0) > 0
}

/** `POST /api/businesses/:businessId/public-events` body (§4.1). Allowlisted enums only, nothing free-form. */
@JsonClass(generateAdapter = true)
data class BusinessPublicEventRequest(
    /** `map_card_open` · `cta_call` · `cta_directions` · `cta_website` · `cta_message` · `cta_quote` · `cta_book`. */
    val event: String,
    /** `business_map` · `business_page` · `business_moment` · `pulse_reply` · `search` · `mail_coupon`. */
    val source: String,
)

/** `PATCH /api/businesses/:businessId/customers/:userId/meta` body: send only what changed; "" or null clears the note. */
@JsonClass(generateAdapter = true)
data class BusinessCustomerMetaRequest(
    val tags: List<String>? = null,
    @Json(name = "private_note") val privateNote: String? = null,
)

/** The PATCH's answer: the updated row, or (from a leaner server) the saved fields alone. */
@JsonClass(generateAdapter = true)
data class BusinessCustomerMetaResponse(
    val customer: BusinessCustomerDto? = null,
    val tags: List<String>? = null,
    @Json(name = "private_note") val privateNote: String? = null,
    @Json(name = "note_updated_at") val noteUpdatedAt: String? = null,
)
