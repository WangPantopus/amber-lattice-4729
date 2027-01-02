@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.businesses

import app.pantopus.android.data.api.models.businessdiscovery.BusinessBookingPageDto
import app.pantopus.android.data.api.models.businessdiscovery.BusinessLiveMomentDto
import app.pantopus.android.data.api.models.common.JsonValue
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.data.api.models.orders.ItemDeliveryDto
import app.pantopus.android.data.api.models.orders.ItemShippingDto
import app.pantopus.android.data.api.models.orders.ReturnRuleDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.api.models.rewards.GiftCardOfferDto
import app.pantopus.android.data.api.models.rewards.LoyaltySummaryDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Lightweight business "user" projection emitted alongside every
 * [BusinessMembership] row. The backend joins `User`
 * (account_type='business') plus `city, state` for the locality body
 * (T6.3f added city/state to the SELECT).
 */
@JsonClass(generateAdapter = true)
data class BusinessUserDto(
    val id: String,
    val username: String? = null,
    val name: String? = null,
    val email: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    @Json(name = "account_type") val accountType: String? = null,
    val city: String? = null,
    val state: String? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
)

/**
 * Optional `BusinessProfile` join — present when the business has
 * onboarded a profile (categories, logo, description). Always null for
 * freshly-created businesses with no profile yet.
 */
@JsonClass(generateAdapter = true)
data class BusinessProfileDto(
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "business_type") val businessType: String? = null,
    val categories: List<String>? = null,
    @Json(name = "is_published") val isPublished: Boolean? = null,
    @Json(name = "logo_file_id") val logoFileId: String? = null,
    @Json(name = "banner_file_id") val bannerFileId: String? = null,
    val description: String? = null,
    // unverified / self_attested / document_verified / government_verified:
    // what the server checks. The verified mark follows it
    // (MyBusinessesViewModel.isVerified).
    @Json(name = "verification_status") val verificationStatus: String? = null,
    // bi0_unverified … bi4_authority. Read only when a server doesn't send
    // verification_status.
    @Json(name = "identity_verification_tier") val identityVerificationTier: String? = null,
)

/** Per-business stats band — `stats` block on each membership row. */
@JsonClass(generateAdapter = true)
data class BusinessStatsDto(
    @Json(name = "open_chats") val openChats: Int = 0,
    @Json(name = "bookings_this_week") val bookingsThisWeek: Int = 0,
)

/** One member chip in the team stack. `initials` is always present. */
@JsonClass(generateAdapter = true)
data class BusinessTeamChipDto(
    val name: String? = null,
    val initials: String? = null,
    @Json(name = "avatar_file_id") val avatarFileId: String? = null,
)

/** Team summary — `team` block on each membership row. */
@JsonClass(generateAdapter = true)
data class BusinessTeamSummaryDto(
    val count: Int = 0,
    val members: List<BusinessTeamChipDto> = emptyList(),
)

/**
 * One row from `/api/businesses/my-businesses` — the membership +
 * business projection used by the My businesses screen. Route:
 * `backend/routes/businesses.js:682`.
 */
@JsonClass(generateAdapter = true)
data class BusinessMembership(
    val id: String,
    @Json(name = "role_base") val roleBase: String? = null,
    val title: String? = null,
    @Json(name = "joined_at") val joinedAt: String? = null,
    @Json(name = "business_user_id") val businessUserId: String,
    val business: BusinessUserDto,
    val profile: BusinessProfileDto? = null,
    val stats: BusinessStatsDto? = null,
    val team: BusinessTeamSummaryDto? = null,
)

/** `GET /api/businesses/my-businesses` envelope. */
@JsonClass(generateAdapter = true)
data class MyBusinessesResponse(
    val businesses: List<BusinessMembership>,
)

// ---------------------------------------------------------------------------
// P1.6 — Business Profile screen DTOs
// ---------------------------------------------------------------------------

/**
 * Full Business "User" row returned by `GET /api/businesses/:businessId`.
 * The backend `select('*')` projects every column; we decode only the
 * fields the Business Profile screen renders.
 */
@JsonClass(generateAdapter = true)
data class BusinessUserDetailDto(
    val id: String,
    val username: String? = null,
    val name: String? = null,
    val email: String? = null,
    val bio: String? = null,
    val tagline: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    @Json(name = "cover_photo_url") val coverPhotoUrl: String? = null,
    @Json(name = "account_type") val accountType: String? = null,
    val city: String? = null,
    val state: String? = null,
    val verified: Boolean? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "followers_count") val followersCount: Int? = null,
    @Json(name = "gigs_completed") val gigsCompleted: Int? = null,
    @Json(name = "created_at") val createdAt: String? = null,
)

/**
 * Geo point projection. The backend's `parsePostGISPoint`
 * (`backend/routes/businesses.js`) sends `{ longitude, latitude }`; the older
 * `{ lat, lng }` shape is still accepted. Read [lat] / [lng].
 */
@JsonClass(generateAdapter = true)
data class BusinessGeoPoint(
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "lat") val legacyLat: Double? = null,
    @Json(name = "lng") val legacyLng: Double? = null,
) {
    val lat: Double? get() = latitude ?: legacyLat
    val lng: Double? get() = longitude ?: legacyLng
}

/** Dashboard comparison only. These fields confer no authority to start work or pay. */
@JsonClass(generateAdapter = true)
data class BusinessLocationPlanDto(
    val revision: Int? = null,
    @Json(name = "location_id") val locationId: String? = null,
    val tier: String? = null,
    val reason: String? = null,
    val features: List<LocationPlanFeatureDto>? = null,
    @Json(name = "billing_owner") val billingOwner: String? = null,
    @Json(name = "paid_through") val paidThrough: String? = null,
    @Json(name = "trial_ends_at") val trialEndsAt: String? = null,
    val paused: Boolean? = null,
    @Json(name = "cancel_at_period_end") val cancelAtPeriodEnd: Boolean? = null,
    @Json(name = "next_tier") val nextTier: String? = null,
)

@JsonClass(generateAdapter = true)
data class LocationPlanFeatureDto(
    val key: String,
    val label: String,
    val tier: String,
    val included: Boolean,
    val reason: String,
)

/** A single `BusinessLocation` row. */
@JsonClass(generateAdapter = true)
data class BusinessLocationDto(
    val id: String,
    val label: String? = null,
    @Json(name = "is_primary") val isPrimary: Boolean? = null,
    val address: String? = null,
    val address2: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipcode: String? = null,
    val country: String? = null,
    val location: BusinessGeoPoint? = null,
    val phone: String? = null,
    val email: String? = null,
    val timezone: String? = null,
    /** Set on the public view of a home-based business's location, whose point is approximate. */
    @Json(name = "is_home_based") val isHomeBased: Boolean? = null,
    /** The team's own rows carry the type and exact-location switch instead. */
    @Json(name = "location_type") val locationType: String? = null,
    @Json(name = "show_exact_location") val showExactLocation: Boolean? = null,
    /** Public pages only: open at this moment, its holiday hours counted; null when that isn't known. */
    @Json(name = "is_open_now") val isOpenNow: Boolean? = null,
    @Json(name = "is_customer_facing") val isCustomerFacing: Boolean? = null,
    @Json(name = "service_area") val serviceArea: BusinessLocationAreaDto? = null,
    @Json(name = "location_plan") val locationPlan: BusinessLocationPlanDto? = null,
) {
    val currentLocationPlan: BusinessLocationPlanDto?
        get() = locationPlan?.takeIf { it.revision == 181 && it.locationId == id && it.features != null }

    /**
     * A home-based business's location that the public sees only approximately (the API's rule:
     * `home_based_private` without "show exact location"), so it gets no directions.
     */
    val isApproximateHome: Boolean
        get() = isHomeBased == true || (locationType == "home_based_private" && showExactLocation != true)

    /**
     * The street line with the suite, as the owner typed it ("805 Broadway Street, Suite 500"), or null when
     * there's no street (a private home-based business's public location has neither).
     */
    val streetLine: String?
        get() =
            listOfNotNull(address?.trim(), address2?.trim())
                .filter { it.isNotEmpty() }
                .joinToString(", ")
                .ifEmpty { null }
}

/** How far from a location the business travels (`BusinessLocation.service_area`). */
@JsonClass(generateAdapter = true)
data class BusinessLocationAreaDto(
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    @Json(name = "center_lat") val centerLat: Double? = null,
    @Json(name = "center_lng") val centerLng: Double? = null,
)

/**
 * Full `BusinessProfile` row returned by `GET /api/businesses/:businessId`
 * (and folded in by the public payload). Only fields the iOS screen
 * actually renders are decoded.
 */
@JsonClass(generateAdapter = true)
data class BusinessProfileDetailDto(
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "business_type") val businessType: String? = null,
    val categories: List<String>? = null,
    val description: String? = null,
    @Json(name = "logo_file_id") val logoFileId: String? = null,
    @Json(name = "banner_file_id") val bannerFileId: String? = null,
    @Json(name = "public_email") val publicEmail: String? = null,
    @Json(name = "public_phone") val publicPhone: String? = null,
    val website: String? = null,
    @Json(name = "founded_year") val foundedYear: Int? = null,
    @Json(name = "employee_count") val employeeCount: String? = null,
    @Json(name = "service_area") val serviceArea: BusinessServiceAreaDto? = null,
    @Json(name = "founding_badge") val foundingBadge: Boolean? = null,
    @Json(name = "is_published") val isPublished: Boolean? = null,
    @Json(name = "published_at") val publishedAt: String? = null,
    // The verified mark follows this, as on My businesses and the owner header
    // (MyBusinessesViewModel.isVerified).
    @Json(name = "verification_status") val verificationStatus: String? = null,
    // bi0_unverified … bi4_authority: read only when a server doesn't send
    // verification_status.
    @Json(name = "identity_verification_tier") val identityVerificationTier: String? = null,
    @Json(name = "primary_location") val primaryLocation: BusinessLocationDto? = null,
    /**
     * Social / booking links keyed by network name. Untyped for the same
     * reason as [attributes] — `social_links` is user-writable jsonb, so a
     * null or non-string member must not fail the whole decode. Callers
     * coerce with `EditBusinessPageMapper.stringMap`.
     */
    @Json(name = "social_links") val socialLinks: JsonValue? = null,
    /**
     * Free-form profile attributes (e.g. `price_level`). Untyped because the
     * jsonb column holds provider-shaped values — mirrors the iOS
     * `[String: JSONValue]`.
     */
    val attributes: JsonValue? = null,
)

/**
 * `access` sub-object returned by business detail and team endpoints.
 */
@JsonClass(generateAdapter = true)
data class BusinessAccessDto(
    val hasAccess: Boolean = false,
    val isOwner: Boolean = false,
    @Json(name = "role_base") val roleBase: String? = null,
    val permissions: List<String> = emptyList(),
) {
    /** Whether this answer allows [permission]. An owner holds every permission; an empty answer allows nothing. */
    fun allows(permission: String): Boolean = hasAccess && (isOwner || permission in permissions)
}

/** The `business_permission` names the owner screens check (`backend/utils/businessPermissions.js`). */
object BusinessPermission {
    const val PROFILE_EDIT = "profile.edit"
    const val LOCATIONS_EDIT = "locations.edit"
    const val HOURS_VIEW = "hours.view"
    const val HOURS_EDIT = "hours.edit"
    const val CATALOG_VIEW = "catalog.view"
    const val CATALOG_EDIT = "catalog.edit"
    const val CATALOG_MANAGE = "catalog.manage"
    const val PAGES_EDIT = "pages.edit"
    const val TEAM_VIEW = "team.view"
    const val TEAM_INVITE = "team.invite"
    const val TEAM_MANAGE = "team.manage"
    const val REVIEWS_VIEW = "reviews.view"
    const val REVIEWS_RESPOND = "reviews.respond"
    const val MAIL_VIEW = "mail.view"
    const val INSIGHTS_VIEW = "insights.view"
    const val SENSITIVE_VIEW = "sensitive.view"
    const val FINANCE_VIEW = "finance.view"
    const val FINANCE_MANAGE = "finance.manage"
    const val PULSE_REPLY = "pulse.reply"
    const val MOMENTS_POST = "moments.post"
    const val INBOX_REPLY = "inbox.reply"

    /** Wave D: the counter's queue (accept, ready, picked up, sold out, pause). */
    const val ORDERS_MANAGE = "orders.manage"
}

/**
 * `GET /api/businesses/:businessId` envelope — route
 * `backend/routes/businesses.js:912`.
 */
@JsonClass(generateAdapter = true)
data class BusinessDetailResponse(
    val business: BusinessUserDetailDto,
    val profile: BusinessProfileDetailDto? = null,
    val locations: List<BusinessLocationDto> = emptyList(),
    val access: BusinessAccessDto? = null,
    /** Whether the viewer can ask it for a quote (Wave C); absent for its own team. */
    @Json(name = "can_ask_quote") val canAskQuote: Boolean? = null,
    /** Whether its counter takes payments now; absent for its own team, and from a server that doesn't say. */
    @Json(name = "takes_payments") val takesPayments: Boolean? = null,
)

/**
 * One `BusinessHours` row returned in `/public/:username`. `day_of_week`
 * is `0..6` (Sunday=0). Closed days have `is_closed = true` and `null`
 * open/close strings.
 */
@JsonClass(generateAdapter = true)
data class BusinessHoursDto(
    val id: String? = null,
    @Json(name = "location_id") val locationId: String? = null,
    @Json(name = "day_of_week") val dayOfWeek: Int,
    @Json(name = "open_time") val openTime: String? = null,
    @Json(name = "close_time") val closeTime: String? = null,
    @Json(name = "is_closed") val isClosed: Boolean? = null,
    val notes: String? = null,
)

/** One day whose hours differ from the week's: a holiday closure, or hours of its own (`BusinessSpecialHours`). */
@JsonClass(generateAdapter = true)
data class BusinessSpecialHoursDto(
    val id: String? = null,
    @Json(name = "location_id") val locationId: String? = null,
    /** `YYYY-MM-DD`, the business's own calendar day. */
    val date: String,
    val label: String? = null,
    @Json(name = "open_time") val openTime: String? = null,
    @Json(name = "close_time") val closeTime: String? = null,
    @Json(name = "is_closed") val isClosed: Boolean? = null,
    val notes: String? = null,
)

/**
 * `BusinessCatalogItem` row. Used by the Services tab. Donation /
 * product items pass through too — the renderer just shows the kind
 * label and the price (or "Variable" when prices aren't set).
 */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemDto(
    val id: String,
    val name: String,
    val description: String? = null,
    val kind: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_max_cents") val priceMaxCents: Int? = null,
    @Json(name = "price_unit") val priceUnit: String? = null,
    val currency: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    @Json(name = "is_featured") val isFeatured: Boolean? = null,
    /** Customers can ask for a quote on it (Wave C). */
    @Json(name = "can_ask_quote") val canAskQuote: Boolean? = null,
    /** Its times can be booked online; null: they can't (Wave C). */
    @Json(name = "book_url") val bookUrl: String? = null,
    val booking: BusinessCatalogBookingDto? = null,
    @Json(name = "category_id") val categoryId: String? = null,
    @Json(name = "category_name") val categoryName: String? = null,
    @Json(name = "duration_minutes") val durationMinutes: Int? = null,
    /** Wave D: it can go in a bag. Every field below is absent from an older server. */
    @Json(name = "is_orderable") val isOrderable: Boolean? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    /** Three or fewer left; the count itself is the business's own. */
    @Json(name = "low_stock") val lowStock: Boolean? = null,
    /** The shop counted it by hand a while ago, and it may have run out since. */
    @Json(name = "stock_unsure") val stockUnsure: Boolean? = null,
    /** Where orders are accepted right away, one with this waits for the shop. */
    @Json(name = "looks_first") val looksFirst: Boolean? = null,
    @Json(name = "prep_minutes") val prepMinutes: Int? = null,
    val modifiers: List<CatalogModifierGroupDto>? = null,
    /** The locations it is sold at; null is every one. */
    @Json(name = "sold_at_location_ids") val soldAt: List<String>? = null,
    /** Its pickup window and last moment to order, where it is offered as a batch. */
    val batch: ItemBatchDto? = null,
    /** Only while the shop really brings it. */
    val delivery: ItemDeliveryDto? = null,
    /** Only while the shop really ships it. */
    val shipping: ItemShippingDto? = null,
    /** "Ships too": only where the shop has more ways than pickup. */
    @Json(name = "ways_text") val waysText: String? = null,
    /** Whether it can be sent back, once the shop has chosen. */
    val returns: ReturnRuleDto? = null,
)

/** Where a service's times are, and what booking one costs then. */
@JsonClass(generateAdapter = true)
data class BusinessCatalogBookingDto(
    @Json(name = "page_slug") val pageSlug: String? = null,
    @Json(name = "event_type_slug") val eventTypeSlug: String? = null,
    /** What is paid when booking; null or 0: nothing. */
    @Json(name = "pay_now_cents") val payNowCents: Int? = null,
    /** "$60.00 deposit now, $160.00 after". */
    @Json(name = "pay_text") val payText: String? = null,
)

/**
 * `GET /api/businesses/:businessId/catalog/items` envelope — the
 * owner/staff catalog read. Route `backend/routes/businesses.js:2386`.
 */
@JsonClass(generateAdapter = true)
data class BusinessCatalogItemsResponse(
    val items: List<BusinessCatalogItemDto> = emptyList(),
)

/**
 * `GET /api/businesses/public/:username` response (subset). Only the
 * fields the Business Profile screen reads are decoded; the response is
 * far larger (pages, blocks, founding slot, …). [business] resolves a
 * `/b/:username` link to the business id.
 * Route `backend/routes/businesses.js:3416`.
 */
@JsonClass(generateAdapter = true)
data class BusinessPublicResponse(
    val hours: List<BusinessHoursDto> = emptyList(),
    val catalog: List<BusinessCatalogItemDto> = emptyList(),
    val business: BusinessUserDto? = null,
    /**
     * The official licence, bond and insurance lines (P1), present only while `business_claim` is on for the viewer
     * and a public record is linked to the business by a proof. Absent otherwise: today's answer reads unchanged.
     */
    @Json(name = "trust_lines") val trustLines: List<BusinessTrustLineDto>? = null,
    @Json(name = "trust_source") val trustSource: String? = null,
    @Json(name = "trust_checked_on") val trustCheckedOn: String? = null,
    /** Its booking page while customers can book it (business map CONTRACT 11); null from an older server. */
    @Json(name = "booking") val booking: BusinessBookingPageDto? = null,
    /** Its newest live Business Moments the reader may see, at most two (CONTRACT 11). */
    @Json(name = "active_moments") val activeMoments: List<BusinessLiveMomentDto> = emptyList(),
    /** Its holiday hours over the next 30 days; none from an older server. */
    @Json(name = "special_hours") val specialHours: List<BusinessSpecialHoursDto> = emptyList(),
    val locations: List<BusinessLocationDto> = emptyList(),
    /** Wave D: how it takes orders now; null from an older server. */
    val commerce: StorefrontCommerceDto? = null,
    /** Its punch card, only while it is on (Wave 1). */
    @Json(name = "loyalty_summary") val loyaltySummary: LoyaltySummaryDto? = null,
    /** It sells gift cards to this person; absent while they are off. */
    @Json(name = "gift_cards") val giftCards: GiftCardOfferDto? = null,
)

// ---------------------------------------------------------------------------
// P1-C — Owner dashboard DTOs
// ---------------------------------------------------------------------------

/**
 * One onboarding-checklist row from the owner dashboard. Drives the
 * profile-strength card's completion list (`label` + `done`).
 */
@JsonClass(generateAdapter = true)
data class BusinessOnboardingItemDto(
    val key: String,
    val done: Boolean,
    val label: String,
)

/** The `onboarding` block: the checklist plus its completed / total tallies. */
@JsonClass(generateAdapter = true)
data class BusinessOnboardingDto(
    val checklist: List<BusinessOnboardingItemDto> = emptyList(),
    @Json(name = "completed_count") val completedCount: Int = 0,
    @Json(name = "total_count") val totalCount: Int = 0,
)

/**
 * Subset of the `profile` block the owner dashboard reads (publish state +
 * edit recency). The public render comes from the detail fetch.
 */
@JsonClass(generateAdapter = true)
data class BusinessDashboardProfileDto(
    @Json(name = "is_published") val isPublished: Boolean? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    /** Same fields the My businesses card reads for its verified mark. */
    @Json(name = "verification_status") val verificationStatus: String? = null,
    @Json(name = "identity_verification_tier") val identityVerificationTier: String? = null,
)

/**
 * `GET /api/businesses/:businessId/dashboard` response (subset) — the
 * owner-scoped fetch: publish state, edit recency, and the onboarding
 * checklist behind the profile-strength card. Route
 * `backend/routes/businesses.js:979`.
 */
@JsonClass(generateAdapter = true)
data class BusinessDashboardResponse(
    val profile: BusinessDashboardProfileDto? = null,
    val onboarding: BusinessOnboardingDto? = null,
    val access: BusinessAccessDto? = null,
    /** Wave F: the business's switches the app's navigation needs before Insights loads; null from an older server. */
    val features: BusinessDashboardFeaturesDto? = null,
    /** Wave D: how the business takes orders; null from an older server. */
    @Json(name = "commerce_settings") val commerceSettings: CommerceSettingsDto? = null,
    /** Orders waiting to be accepted; only for a person with `orders.manage`. */
    @Json(name = "pending_orders_count") val pendingOrdersCount: Int? = null,
    /** Pickups due today or late, in the shop's time zone. */
    @Json(name = "pickup_waiting") val pickupWaiting: BusinessPickupWaitingDto? = null,
    /** Customers who asked for their money back and wait; only for a person who may refund. */
    @Json(name = "refund_asks") val refundAsks: BusinessRefundAsksDto? = null,
    /** Returns that wait; only for a person who may refund. The same keys as [refundAsks]. */
    @Json(name = "return_asks") val returnAsks: BusinessRefundAsksDto? = null,
    /** People who asked for a table and wait; only for a person who may answer. */
    @Json(name = "table_requests") val tableRequests: BusinessTableRequestsDto? = null,
    /** Streets that want a Crew Day this business could run; only for a person who may set one up. */
    @Json(name = "crew_day_requests") val crewDayRequests: BusinessCrewDayRequestsDto? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessPickupWaitingDto(
    val count: Int = 0,
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class BusinessCrewDayRequestsDto(
    val count: Int = 0,
    /** "Maple Lane wants a Crew Day", or "3 homes near you want a Crew Day". */
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class BusinessTableRequestsDto(
    val count: Int = 0,
    /** "A table for 7 on Saturday?", or "3 table requests". */
    val line: String = "",
    /** The one there is; null with several. */
    @Json(name = "request_id") val requestId: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessRefundAsksDto(
    val count: Int = 0,
    /** "1 refund asked for". */
    val line: String = "",
    /** The one that ends first. */
    @Json(name = "order_id") val orderId: String? = null,
)

/** `GET /:businessId/dashboard` → `features` (Wave F). */
@JsonClass(generateAdapter = true)
data class BusinessDashboardFeaturesDto(
    /** `business_insights_v2` for this business: the Insights screen, the queue and the Customers row. */
    @Json(name = "insights_v2") val insightsV2: Boolean = false,
)

/**
 * `views` block — total + trend against the previous window of equal length. [trend] stays a whole number for older
 * apps (0 when there is nothing to compare); a Wave F server adds [trendPct], the honest trend, null when the previous
 * window counted nothing (no pill then). [byDay] is the server's zero-filled calendar days in its `timezone`, drawn as
 * given.
 */
@JsonClass(generateAdapter = true)
data class BusinessInsightsViewsDto(
    val total: Int = 0,
    val trend: Int? = null,
    @Json(name = "trend_pct") val trendPct: Int? = null,
    @Json(name = "by_day") val byDay: List<BusinessInsightsDayDto>? = null,
    @Json(name = "by_source") val bySource: List<BusinessInsightsSourceDto>? = null,
)

/** `followers` block — running total (all-time), new in-period, and trend ([trendPct] on a Wave F server). */
@JsonClass(generateAdapter = true)
data class BusinessInsightsFollowersDto(
    val total: Int = 0,
    val new: Int = 0,
    val trend: Int? = null,
    @Json(name = "trend_pct") val trendPct: Int? = null,
)

/** `reviews` block — in-period count, trend, and period average; v2 adds the all-time count and unreplied ones. */
@JsonClass(generateAdapter = true)
data class BusinessInsightsReviewsDto(
    val count: Int = 0,
    val trend: Int? = null,
    @Json(name = "trend_pct") val trendPct: Int? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    /** Wave F: the rating the public page shows (all-time); null with no reviews. */
    @Json(name = "average_rating_all_time") val averageRatingAllTime: Double? = null,
    @Json(name = "total_count") val totalCount: Int? = null,
    @Json(name = "unreplied_count") val unrepliedCount: Int? = null,
)

/**
 * `GET /api/businesses/:businessId/insights?period=7d|30d|90d` — the owner dashboard's "This week" tiles and, on a
 * Wave F server (`business_insights_v2` on), the Insights screen. An older server always sends [views], [followers]
 * and [reviews]; a Wave F server sends `null` for any section that failed or timed out (named in [unavailable]), so
 * every section is nullable here. [capabilities] marks the v2 shape. Route `backend/routes/businesses.js:4506`
 * (`backend/services/businessInsights/` on a Wave F server).
 */
@JsonClass(generateAdapter = true)
data class BusinessInsightsResponse(
    val period: String? = null,
    val days: Int? = null,
    @Json(name = "generated_at") val generatedAt: String? = null,
    /** The IANA time zone the days are counted in (the business's own; Wave F). */
    val timezone: String? = null,
    val capabilities: BusinessInsightsCapabilitiesDto? = null,
    val views: BusinessInsightsViewsDto? = null,
    val followers: BusinessInsightsFollowersDto? = null,
    val reviews: BusinessInsightsReviewsDto? = null,
    val funnel: BusinessInsightsFunnelDto? = null,
    val presence: BusinessInsightsPresenceDto? = null,
    val services: BusinessInsightsServicesDto? = null,
    val customers: BusinessInsightsCustomersDto? = null,
    /** Null whenever the caller lacks `finance.view` (F-INV-4): never shown as $0. */
    val revenue: BusinessInsightsRevenueDto? = null,
    @Json(name = "local_potential") val localPotential: BusinessLocalPotentialDto? = null,
    @Json(name = "action_queue") val actionQueue: BusinessActionQueueDto? = null,
    /** The sections that failed or timed out this time (each is null above). */
    val unavailable: List<String>? = null,
    /** What Insights draws, written once for every app; null from an older server. */
    val page: BusinessInsightsPageDto? = null,
) {
    /** A Wave F server answered: the sections, the zero-filled days and the honest (nullable) trends apply. */
    val isV2: Boolean get() = capabilities != null
}

/**
 * One enriched `Review` row from the owner reviews endpoint. `comment` is the
 * body; `ownerResponse` is the published reply (null → the owner can reply).
 * Route `backend/routes/businesses.js:3441`.
 */
@JsonClass(generateAdapter = true)
data class BusinessOwnerReviewDto(
    val id: String,
    val rating: Int = 0,
    val comment: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "owner_response") val ownerResponse: String? = null,
    @Json(name = "reviewer_name") val reviewerName: String? = null,
    @Json(name = "reviewer_avatar") val reviewerAvatar: String? = null,
    @Json(name = "gig_title") val gigTitle: String? = null,
    /** This person paid the business through Pantopus before writing (Wave C). */
    @Json(name = "paid_customer") val paidCustomer: Boolean? = null,
    @Json(name = "media_urls") val mediaUrls: List<String>? = null,
)

/** `GET /api/businesses/:businessId/reviews` response (subset). */
@JsonClass(generateAdapter = true)
data class BusinessOwnerReviewsResponse(
    val reviews: List<BusinessOwnerReviewDto> = emptyList(),
    val total: Int? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    /** Of all the reviews, how many gave each number of stars: `{"1":0,…,"5":19}` (Wave C). */
    val distribution: Map<String, Int>? = null,
)

/** Body for `POST /api/businesses/:businessId/reviews/:reviewId/respond`. */
@JsonClass(generateAdapter = true)
data class BusinessReviewRespondRequest(
    val response: String,
)

/** `POST` and `DELETE /api/businesses/:businessId/follow` and `GET …/follow/status` responses. */
@JsonClass(generateAdapter = true)
data class BusinessFollowResponse(
    val following: Boolean = true,
    /** Only `GET …/follow/status` counts them. */
    @Json(name = "follower_count") val followerCount: Int? = null,
)

/**
 * Body for `POST /api/businesses/:businessId/inbox/start`.
 * Route `backend/routes/businesses.js:3939`.
 */
@JsonClass(generateAdapter = true)
data class StartBusinessInquiryRequest(
    val subject: String? = null,
    /** Wave F: `quote` when this open is "Ask for a quote", so Insights counts a quote request. */
    val intent: String? = null,
    /** Wave F: where the person opened the chat from (allowlisted); a customer's way in if they accept a quote. */
    val source: String? = null,
)

/**
 * Response from `POST /api/businesses/:businessId/inbox/start`.
 * Backend returns camelCase (`roomId`, `existing`).
 */
@JsonClass(generateAdapter = true)
data class StartBusinessInquiryResponse(
    val roomId: String,
    val existing: Boolean? = null,
)

/**
 * `GET /api/businesses/:businessId/locations` response.
 * Route `backend/routes/businesses.js:1742`.
 */
@JsonClass(generateAdapter = true)
data class BusinessLocationsResponse(
    val locations: List<BusinessLocationDto> = emptyList(),
)

// ---------------------------------------------------------------------------
// Create business wizard (check-username + create-full)
// ---------------------------------------------------------------------------

/**
 * `GET /api/businesses/check-username` response.
 * Route `backend/routes/businesses.js:358`.
 */
@JsonClass(generateAdapter = true)
data class UsernameAvailabilityDto(
    val available: Boolean,
    /** `reserved` | `taken` | `invalid` | `error` when unavailable. */
    val reason: String? = null,
)

/**
 * Optional location block for `POST /api/businesses/create-full`.
 * Route `backend/routes/businesses.js:554`.
 */
@JsonClass(generateAdapter = true)
data class CreateBusinessLocationPayload(
    val address: String,
    /** Its suite or unit; empty says the screen asked and there is none, null that it didn't ask. */
    val address2: String? = null,
    val city: String,
    val state: String? = null,
    val zipcode: String? = null,
    val country: String = "US",
)

/**
 * One hours row for `POST /api/businesses/create-full`.
 * Route `backend/routes/businesses.js:554`.
 */
@JsonClass(generateAdapter = true)
data class CreateBusinessHoursPayload(
    @Json(name = "day_of_week") val dayOfWeek: Int,
    @Json(name = "open_time") val openTime: String? = null,
    @Json(name = "close_time") val closeTime: String? = null,
    @Json(name = "is_closed") val isClosed: Boolean = false,
)

/**
 * Body for `POST /api/businesses/create-full`.
 * Route `backend/routes/businesses.js:554`.
 */
@JsonClass(generateAdapter = true)
data class CreateBusinessFullRequest(
    val name: String,
    val username: String,
    val email: String,
    @Json(name = "business_type") val businessType: String? = null,
    val categories: List<String>? = null,
    val description: String? = null,
    @Json(name = "public_phone") val publicPhone: String? = null,
    val website: String? = null,
    val location: CreateBusinessLocationPayload? = null,
    val hours: List<CreateBusinessHoursPayload>? = null,
)

/**
 * `POST /api/businesses/create-full` response.
 * Route `backend/routes/businesses.js:554`.
 */
@JsonClass(generateAdapter = true)
data class CreateBusinessFullResponse(
    val message: String? = null,
    val business: BusinessUserDto,
    @Json(name = "location_id") val locationId: String? = null,
)

// ---------------------------------------------------------------------------
// A13.10 — Edit business page mutations
// ---------------------------------------------------------------------------

/**
 * `PATCH /api/businesses/:businessId` body — `updateBusinessSchema`
 * (`backend/routes/businesses.js:124`). Unspecified keys are left untouched,
 * but `social_links` / `attributes` are jsonb columns the route *replaces*
 * wholesale — send the whole merged object, never a single-key one.
 */
@JsonClass(generateAdapter = true)
data class UpdateBusinessRequest(
    val name: String? = null,
    val tagline: String? = null,
    val description: String? = null,
    val categories: List<String>? = null,
    /** One of the server's `ENTITY_TYPES` keys. */
    @Json(name = "business_type") val businessType: String? = null,
    @Json(name = "public_email") val publicEmail: String? = null,
    @Json(name = "public_phone") val publicPhone: String? = null,
    val website: String? = null,
    @Json(name = "social_links") val socialLinks: Map<String, String>? = null,
    /** Untyped so non-string attribute values round-trip unchanged. */
    val attributes: JsonValue? = null,
    @Json(name = "is_published") val isPublished: Boolean? = null,
    /** `{ city, state, zipcode }` for a business that goes to its customers. */
    @Json(name = "service_area") val serviceArea: JsonValue? = null,
)

/** Body for `POST /api/businesses/:businessId/locations` (`createLocationSchema`). */
@JsonClass(generateAdapter = true)
data class CreateBusinessLocationRequest(
    val address: String,
    val city: String,
    val state: String? = null,
    val zipcode: String? = null,
    val country: String = "US",
    val label: String? = null,
    @Json(name = "is_primary") val isPrimary: Boolean = true,
    /** The listing's own point, when it has one: the route stores it as given instead of geocoding the address. */
    val latitude: Double? = null,
    val longitude: Double? = null,
    val address2: String? = null,
    val phone: String? = null,
    /** What the place is (`CUSTOMER_FACING`, `HOME_BASED_PRIVATE`…), which decides what customers see of it. */
    @Json(name = "location_intent") val locationIntent: String? = null,
    @Json(name = "show_exact_location") val showExactLocation: Boolean? = null,
    @Json(name = "service_area") val serviceArea: BusinessLocationAreaDto? = null,
    @Json(name = "place_id") val placeId: String? = null,
)

/** `DELETE …/locations/:locationId`: what the removed location leaves to be done. */
@JsonClass(generateAdapter = true)
data class BusinessLocationRemovedResponse(
    /** How many items were sold only there. */
    @Json(name = "items_sold_nowhere") val itemsSoldNowhere: Int? = null,
    /** How many orders are still to be picked up there; null when the server couldn't count them, [NOT_SAID] from one that doesn't say. */
    @Json(name = "open_orders") val openOrders: Int? = NOT_SAID,
) {
    companion object {
        const val NOT_SAID = -1
    }
}

/** Generic `{ message }` envelope from publish / update success paths. */
@JsonClass(generateAdapter = true)
data class BusinessMutationMessageResponse(
    val message: String? = null,
)

/**
 * One day row for `PUT …/hours` — `weeklyHoursSchema`
 * (`backend/routes/businesses.js:207`).
 */
@JsonClass(generateAdapter = true)
data class SetBusinessHoursDayRequest(
    @Json(name = "day_of_week") val dayOfWeek: Int,
    @Json(name = "open_time") val openTime: String? = null,
    @Json(name = "close_time") val closeTime: String? = null,
    @Json(name = "is_closed") val isClosed: Boolean,
    val notes: String? = null,
)

/** Body for `PUT /api/businesses/:businessId/locations/:locationId/hours`. */
@JsonClass(generateAdapter = true)
data class SetBusinessHoursRequest(
    val hours: List<SetBusinessHoursDayRequest>,
)

/** `GET/PUT …/hours` response envelope. */
@JsonClass(generateAdapter = true)
data class BusinessLocationHoursResponse(
    val hours: List<BusinessHoursDto> = emptyList(),
)

/**
 * `PATCH /api/businesses/:businessId/locations/:locationId` body —
 * `updateLocationSchema` (`backend/routes/businesses.js:190`). `address` is
 * the street line only; the locality lives in its own columns.
 */
@JsonClass(generateAdapter = true)
data class UpdateBusinessLocationRequest(
    val address: String? = null,
    /** Suite / unit. "" clears the saved one; null (left out) keeps it, and the route checks the address with it. */
    val address2: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipcode: String? = null,
    val label: String? = null,
    val phone: String? = null,
    @Json(name = "is_primary") val isPrimary: Boolean? = null,
    /** Left out while the owner didn't change what the place is: sending it runs the whole address check again. */
    @Json(name = "location_intent") val locationIntent: String? = null,
    @Json(name = "show_exact_location") val showExactLocation: Boolean? = null,
    @Json(name = "service_area") val serviceArea: BusinessLocationAreaDto? = null,
    @Json(name = "place_id") val placeId: String? = null,
)

/** `GET …/special-hours`: every special day the location has, past ones too. */
@JsonClass(generateAdapter = true)
data class BusinessSpecialHoursResponse(
    val specialHours: List<BusinessSpecialHoursDto> = emptyList(),
)

/** Envelope for location PATCH. */
@JsonClass(generateAdapter = true)
data class BusinessLocationUpdateResponse(
    val location: BusinessLocationDto? = null,
)

// Business media upload (A12.10 Create Business — logo)

/**
 * `POST /api/upload/business-media/:businessId?type=logo|banner` response
 * (`backend/routes/upload.js:1797`). The server has already written the URL
 * onto the business profile, so callers only need the echoed `url` to
 * render the freshly-uploaded image.
 */
@JsonClass(generateAdapter = true)
data class BusinessMediaUploadResponse(
    val message: String? = null,
    val url: String,
    val key: String? = null,
)
