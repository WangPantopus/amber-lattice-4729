@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.models.mailoffers

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave E, the resident's side: the Home drawer's "Local Offers" shelf, an offer and its coupon, the timed read, the
// in-store QR, the household's offer settings and the rewards summary. Shapes follow
// `frontend/packages/api/src/endpoints/mailCampaigns.ts`, `mailCoupons.ts` and `mailCampaignMoney.ts`. Every route
// answers 404 while `business_mail_campaigns` (or, for the summary, `mailbox_earn_rewards`) is off for the person.

/** The business behind an offer. */
@JsonClass(generateAdapter = true)
data class OfferBusinessDto(
    val id: String,
    val name: String = "",
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    val initials: String? = null,
    val verified: Boolean = false,
    /** What the verification is; null for a business Pantopus has not verified. */
    val verification: OfferVerificationDto? = null,
    /** The page's average stars; null until it has a review. */
    val rating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int = 0,
)

/** "Verified business · State license on file" ([text]), or the label alone. */
@JsonClass(generateAdapter = true)
data class OfferVerificationDto(
    val label: String = "",
    val detail: String? = null,
    val text: String = "",
)

/** Where the campaign's business location is, as its public page shows it. */
@JsonClass(generateAdapter = true)
data class OfferPlaceDto(
    val label: String? = null,
    /** Street address; null for a home-based business that keeps its address private. */
    val address: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipcode: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    /** The point is only near the business: Directions go by name, never by the point. */
    val approximate: Boolean = false,
)

/** From the location's weekly hours: "Open · closes 6 PM". */
@JsonClass(generateAdapter = true)
data class OfferHoursDto(
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "open_line") val openLine: String? = null,
)

/** Whether a verified read of a piece can still pay this reader, and how much. */
@JsonClass(generateAdapter = true)
data class OfferEarnDto(
    val eligible: Boolean = false,
    @Json(name = "reward_cents") val rewardCents: Int = 0,
)

/** A booking a coupon opens: `POST /api/public/book/:page_slug/:event_type_slug` with `offer_redemption_id`. */
@JsonClass(generateAdapter = true)
data class OrderTargetBookingDto(
    @Json(name = "page_slug") val pageSlug: String = "",
    @Json(name = "event_type_slug") val eventTypeSlug: String = "",
)

/** One row of the shelf (`local_offers_shelf.items[]`). */
@JsonClass(generateAdapter = true)
data class LocalOfferItemDto(
    @Json(name = "delivery_id") val deliveryId: String,
    @Json(name = "campaign_id") val campaignId: String? = null,
    /** `offer` (a mailer to the Home) or `customer_note` (a free note to this person). */
    val kind: String = "offer",
    @Json(name = "home_id") val homeId: String? = null,
    val format: String = "coupon",
    val status: String = "delivered",
    val unread: Boolean = false,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "days_left") val daysLeft: Int = 0,
    val business: OfferBusinessDto,
    val headline: String? = null,
    val subline: String? = null,
    /** "25% OFF"; null for a postcard or a note. */
    @Json(name = "offer_pill") val offerPill: String? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    val clipped: Boolean = false,
    val hours: OfferHoursDto? = null,
    /** The row's "+10¢" tag, only where a read can still pay this reader. */
    val earn: OfferEarnDto? = null,
)

@JsonClass(generateAdapter = true)
data class LocalOffersShelfHomeDto(
    @Json(name = "home_id") val homeId: String,
    @Json(name = "max_offers_per_week") val maxOffersPerWeek: Int = 5,
)

/**
 * `local_offers_shelf` on the Home drawer's first Incoming page. The key is absent while the switch is off, the person
 * turned ads off, or every Home shown turned local offers off. Never part of `mail`, `total` or the Mail badge.
 */
@JsonClass(generateAdapter = true)
data class LocalOffersShelfDto(
    val count: Int = 0,
    @Json(name = "unread_count") val unreadCount: Int = 0,
    val items: List<LocalOfferItemDto> = emptyList(),
    val homes: List<LocalOffersShelfHomeDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class OfferOrderTargetDto(
    /**
     * `business_page` (the counter), `catalog_item` or `event_type` (a service booked and paid online), or
     * `storefront_order`.
     */
    val kind: String? = null,
    val id: String? = null,
    val label: String? = null,
    /** The web address of the checkout. */
    val url: String? = null,
    val available: Boolean = true,
    val booking: OrderTargetBookingDto? = null,
    /** Wave D: the business's storefront, where the coupon goes in the bag; null on every other target. */
    val storefront: OfferStorefrontDto? = null,
)

/** The storefront a coupon opens, on one item when [itemId] is set. */
@JsonClass(generateAdapter = true)
data class OfferStorefrontDto(
    @Json(name = "business_id") val businessId: String,
    val username: String? = null,
    @Json(name = "item_id") val itemId: String? = null,
)

/** The campaign's creative, locked once the campaign is funded. */
@JsonClass(generateAdapter = true)
data class OfferCreativeDto(
    val format: String = "coupon",
    val headline: String? = null,
    val subline: String? = null,
    val body: String? = null,
    @Json(name = "hero_image_url") val heroImageUrl: String? = null,
    @Json(name = "fine_print") val finePrint: String? = null,
    @Json(name = "cta_label") val ctaLabel: String? = null,
    @Json(name = "cta_url") val ctaUrl: String? = null,
    /** "25% OFF", "$5 OFF", "FREE COOKIE", "BOGO"; null for a piece with no coupon. */
    @Json(name = "discount_label") val discountLabel: String? = null,
    @Json(name = "discount_type") val discountType: String? = null,
    @Json(name = "discount_value") val discountValue: Int? = null,
    @Json(name = "item_label") val itemLabel: String? = null,
    @Json(name = "min_purchase_cents") val minPurchaseCents: Int = 0,
    /** Where the coupon can be used; the server has answered both spellings (`order`/`online`, `qr`/`instore`). */
    @Json(name = "redemption_mode") val redemptionMode: String? = null,
    @Json(name = "order_target") val orderTarget: OfferOrderTargetDto? = null,
) {
    val isCoupon: Boolean get() = !discountLabel.isNullOrBlank()

    /** The coupon may be used in a Pantopus checkout. */
    val allowsOrder: Boolean get() = isCoupon && redemptionMode in setOf("order", "online", "pantopus", "both")

    /** The coupon may be shown to staff as a QR. */
    val allowsQr: Boolean get() = isCoupon && redemptionMode in setOf("qr", "instore", "in_store", "both")
}

/** The home's coupon for an offer (one per home per campaign). */
@JsonClass(generateAdapter = true)
data class OfferRedemptionDto(
    /** Sent as `offer_redemption_id` to a business checkout. */
    val id: String,
    val status: String = "clipped",
    @Json(name = "reserved_until") val reservedUntil: String? = null,
    /** Names the hold as it stands, for "Cancel that checkout" to cancel that one only. */
    @Json(name = "reservation_version") val reservationVersion: String? = null,
    @Json(name = "redeemed_at") val redeemedAt: String? = null,
    @Json(name = "discount_applied_cents") val discountAppliedCents: Int? = null,
    @Json(name = "order_total_cents") val orderTotalCents: Int? = null,
    /** `online` or `in_store`, once used. */
    val where: String? = null,
) {
    /** A checkout, or an order that waits for its answer, has it: it can't be ordered with or shown meanwhile. */
    val isHeld: Boolean get() = status == "reserved"

    /** The home has it to use: nobody holds it, and it wasn't used and didn't run out. */
    val isReady: Boolean get() = status == "clipped"
}

@JsonClass(generateAdapter = true)
data class LocalOfferDto(
    @Json(name = "delivery_id") val deliveryId: String,
    @Json(name = "campaign_id") val campaignId: String? = null,
    val status: String = "delivered",
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "days_left") val daysLeft: Int = 0,
    @Json(name = "clipped_at") val clippedAt: String? = null,
    @Json(name = "redeemed_at") val redeemedAt: String? = null,
    @Json(name = "vault_mail_id") val vaultMailId: String? = null,
    val business: OfferBusinessDto,
    val creative: OfferCreativeDto = OfferCreativeDto(),
    val redemption: OfferRedemptionDto? = null,
    /** The Home it came to; null for a note addressed to the person. */
    @Json(name = "home_id") val homeId: String? = null,
    /** Where the business is, for Directions; null when it has no published location. */
    val place: OfferPlaceDto? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    val hours: OfferHoursDto? = null,
    /** "Why am I seeing this?", in the server's words. */
    val why: OfferWhyDto? = null,
    /** What this home said about it; the business never sees it. */
    val feedback: String? = null,
    /** What it may say; empty for a note. */
    @Json(name = "feedback_choices") val feedbackChoices: List<OfferFeedbackChoiceDto> = emptyList(),
) {
    val isRedeemed: Boolean get() = status == "redeemed" || redemption?.status == "redeemed"
    val isExpired: Boolean get() = status == "expired" || redemption?.status == "expired"
}

@JsonClass(generateAdapter = true)
data class LocalOfferResponse(
    val offer: LocalOfferDto,
)

@JsonClass(generateAdapter = true)
data class OfferReadStartRequest(
    val platform: String = "android",
    @Json(name = "device_id") val deviceId: String? = null,
)

/** `POST …/read/start`: the timed read's session. The nonce stays in memory only. */
@JsonClass(generateAdapter = true)
data class OfferReadStartDto(
    @Json(name = "session_id") val sessionId: String,
    @Json(name = "session_nonce") val sessionNonce: String,
    @Json(name = "heartbeat_after_ms") val heartbeatAfterMs: Long = 4000,
    @Json(name = "verified_after_ms") val verifiedAfterMs: Long = 8000,
    /** True only where paid reads are on for the reader and this home's read of the campaign isn't verified yet. */
    @Json(name = "earn_eligible") val earnEligible: Boolean = false,
    @Json(name = "earn_reward_cents") val earnRewardCents: Int = 0,
    val offer: LocalOfferDto,
)

@JsonClass(generateAdapter = true)
data class OfferReadBeatRequest(
    @Json(name = "session_id") val sessionId: String,
    @Json(name = "session_nonce") val sessionNonce: String,
    /** Foreground time by this phone's clock; sent with the close only. */
    @Json(name = "active_time_ms") val activeTimeMs: Long? = null,
)

@JsonClass(generateAdapter = true)
data class OfferReadHeartbeatDto(
    val counted: Boolean = false,
    @Json(name = "retry_after_ms") val retryAfterMs: Long? = null,
)

@JsonClass(generateAdapter = true)
data class OfferReadEarnDto(
    val status: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class OfferReadCloseDto(
    val verified: Boolean = false,
    val reason: String? = null,
    /** The home's pending reward, where paid reads are on; null everywhere else. */
    val earn: OfferReadEarnDto? = null,
)

@JsonClass(generateAdapter = true)
data class OfferReleaseRequest(
    @Json(name = "expected_reservation_version") val expectedReservationVersion: String? = null,
)

@JsonClass(generateAdapter = true)
data class OfferClipRequest(
    @Json(name = "save_to_vault") val saveToVault: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class OfferClipDto(
    val offer: LocalOfferDto,
    val redemption: OfferRedemptionDto,
    @Json(name = "vault_mail_id") val vaultMailId: String? = null,
)

/** `GET …/qr`: what to draw, the code a cashier can type, and when to ask again. */
@JsonClass(generateAdapter = true)
data class OfferQrDto(
    @Json(name = "qr_payload") val qrPayload: String,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "refresh_after_seconds") val refreshAfterSeconds: Int = 240,
    @Json(name = "manual_code") val manualCode: String = "",
    @Json(name = "redemption_id") val redemptionId: String? = null,
)

@JsonClass(generateAdapter = true)
data class OfferReleaseDto(
    val released: Boolean = false,
)

/** `POST …/preview`: the sale the coupon would come off; for a service's booking, that service too. */
@JsonClass(generateAdapter = true)
data class OfferPreviewRequest(
    @Json(name = "subtotal_cents") val subtotalCents: Int,
    @Json(name = "page_slug") val pageSlug: String? = null,
    @Json(name = "event_type_slug") val eventTypeSlug: String? = null,
)

/** What the coupon takes off: "25% OFF", "$25.00", and what is left. Nothing is held. */
@JsonClass(generateAdapter = true)
data class OfferPreviewDto(
    /** Sent as `offer_redemption_id` with the booking. */
    @Json(name = "offer_redemption_id") val offerRedemptionId: String,
    val label: String = "",
    @Json(name = "discount_text") val discountText: String = "",
    @Json(name = "net_cents") val netCents: Int,
    @Json(name = "net_text") val netText: String = "",
    /** For a service's booking the coupon goes on: what that booking charges and gives back with it. */
    val booking: OfferPreviewBookingDto? = null,
)

@JsonClass(generateAdapter = true)
data class OfferPreviewBookingDto(
    @Json(name = "pay_now_cents") val payNowCents: Int? = null,
    @Json(name = "pay_now_text") val payNowText: String? = null,
    @Json(name = "balance_text") val balanceText: String? = null,
    @Json(name = "refund_text") val refundText: String? = null,
)

@JsonClass(generateAdapter = true)
data class OfferDismissRequest(
    @Json(name = "stop_business") val stopBusiness: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class OfferDismissDto(
    val dismissed: Boolean = false,
)

// ---- the household's settings ----

@JsonClass(generateAdapter = true)
data class BlockedBusinessDto(
    val id: String,
    val name: String = "",
)

/** One kind of business a household can keep offers to ("Food & drink"); [key] is what is saved. */
@JsonClass(generateAdapter = true)
data class OfferCategoryOptionDto(
    val key: String,
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class HomeMailPreferencesDto(
    @Json(name = "home_id") val homeId: String,
    @Json(name = "allow_local_offers") val allowLocalOffers: Boolean = true,
    @Json(name = "max_offers_per_week") val maxOffersPerWeek: Int = 5,
    @Json(name = "preferred_categories") val preferredCategories: List<String> = emptyList(),
    @Json(name = "blocked_business_ids") val blockedBusinessIds: List<String> = emptyList(),
    @Json(name = "blocked_businesses") val blockedBusinesses: List<BlockedBusinessDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class HomeMailPreferencesResponse(
    val preferences: HomeMailPreferencesDto,
    /** The Home's owner or an admin; everyone else reads. */
    @Json(name = "can_edit") val canEdit: Boolean = false,
    @Json(name = "removed_unopened") val removedUnopened: Int? = null,
    /** The fixed list `preferred_categories` is chosen from, in the order to show it. */
    @Json(name = "category_options") val categoryOptions: List<OfferCategoryOptionDto> = emptyList(),
)

/**
 * `local_offer` on a mailbox row or letter: a coupon saved to the Vault, or the receipt of an order paid with one.
 * The row is called [label] ("Coupon", "Receipt"), and [deliveryId] opens the live offer.
 */
@JsonClass(generateAdapter = true)
data class MailLocalOfferRef(
    val kind: String = "coupon",
    val label: String = "",
    @Json(name = "delivery_id") val deliveryId: String? = null,
)

/** A change to the settings: only what is set is sent. */
@JsonClass(generateAdapter = true)
data class HomeMailPreferencesPatch(
    @Json(name = "allow_local_offers") val allowLocalOffers: Boolean? = null,
    @Json(name = "max_offers_per_week") val maxOffersPerWeek: Int? = null,
    @Json(name = "preferred_categories") val preferredCategories: List<String>? = null,
    @Json(name = "blocked_business_ids") val blockedBusinessIds: List<String>? = null,
)

// ---- rewards (tier E3) ----

@JsonClass(generateAdapter = true)
data class EarnSummaryItemDto(
    val id: String,
    @Json(name = "business_name") val businessName: String = "",
    @Json(name = "amount_text") val amountText: String = "",
    @Json(name = "clears_at") val clearsAt: String? = null,
    @Json(name = "paid_at") val paidAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class EarnWalletDto(
    @Json(name = "available_cents") val availableCents: Int = 0,
    @Json(name = "available_text") val availableText: String = "",
    val frozen: Boolean = false,
    @Json(name = "cash_out_min_cents") val cashOutMinCents: Int = 0,
    @Json(name = "can_cash_out") val canCashOut: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class EarnClearingDto(
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "total_text") val totalText: String = "",
    val count: Int = 0,
    val hours: Int = 48,
    val items: List<EarnSummaryItemDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class EarnTaxDto(
    val year: Int = 0,
    @Json(name = "ytd_cents") val ytdCents: Int = 0,
    @Json(name = "ytd_text") val ytdText: String = "",
    @Json(name = "threshold_cents") val thresholdCents: Int = 0,
    @Json(name = "threshold_reached") val thresholdReached: Boolean = false,
    @Json(name = "tax_info_required") val taxInfoRequired: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class EarnSummaryDto(
    @Json(name = "reward_cents") val rewardCents: Int = 0,
    val wallet: EarnWalletDto = EarnWalletDto(),
    val clearing: EarnClearingDto = EarnClearingDto(),
    val recent: List<EarnSummaryItemDto> = emptyList(),
    @Json(name = "this_month_text") val thisMonthText: String = "",
    @Json(name = "lifetime_text") val lifetimeText: String = "",
    val tax: EarnTaxDto = EarnTaxDto(),
    /** "Earn from verified local mailers": on until the person turns it off; offers still come either way. */
    @Json(name = "opted_in") val optedIn: Boolean = true,
)

/** `PATCH /api/mailbox/v2/earn/preference`, both ways. */
@JsonClass(generateAdapter = true)
data class EarnPreferenceDto(
    @Json(name = "opted_in") val optedIn: Boolean,
)

/** `GET /api/mailbox/v2/earn/summary`: 404 unless paid reads are open where the person lives. */
@JsonClass(generateAdapter = true)
data class EarnSummaryResponse(
    val earn: EarnSummaryDto,
)
