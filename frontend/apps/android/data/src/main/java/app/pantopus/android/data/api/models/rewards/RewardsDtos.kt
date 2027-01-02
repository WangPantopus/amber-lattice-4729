package app.pantopus.android.data.api.models.rewards

import app.pantopus.android.data.api.models.orders.OrderPaymentSheetDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave 1: a business's punch card, and gift cards good only at the business that sold them
// (`backend/routes/businessLoyalty.js`, `backend/routes/businessGiftCards.js`). Amounts are whole cents, each with the
// server's own words for it (`*_text`).

/** How a punch card is filled: by the number of orders, or by what is spent. */
object LoyaltyKind {
    const val STAMPS = "stamps"
    const val SPEND = "spend"
}

object LoyaltyReward {
    const val FIXED = "fixed_cents"
    const val PERCENT = "percent_off"
}

/** The business's own punch card, as its team sets it up. */
@JsonClass(generateAdapter = true)
data class LoyaltyProgramDto(
    val id: String? = null,
    @Json(name = "is_active") val isActive: Boolean = false,
    @Json(name = "program_kind") val programKind: String = LoyaltyKind.STAMPS,
    val title: String = "",
    @Json(name = "target_value") val targetValue: Int = 0,
    @Json(name = "target_text") val targetText: String? = null,
    @Json(name = "min_order_cents") val minOrderCents: Int = 0,
    @Json(name = "min_order_text") val minOrderText: String? = null,
    @Json(name = "reward_kind") val rewardKind: String = LoyaltyReward.FIXED,
    @Json(name = "reward_value") val rewardValue: Int = 0,
    @Json(name = "reward_max_cents") val rewardMaxCents: Int? = null,
    @Json(name = "reward_expires_days") val rewardExpiresDays: Int? = null,
    @Json(name = "reward_text") val rewardText: String? = null,
)

@JsonClass(generateAdapter = true)
data class LoyaltyStatsDto(
    @Json(name = "enrolled_count") val enrolledCount: Int = 0,
    @Json(name = "rewards_issued") val rewardsIssued: Int = 0,
    @Json(name = "rewards_redeemed") val rewardsRedeemed: Int = 0,
)

/** `GET` and `PUT /api/businesses/:businessId/loyalty`; a null program is one nobody has set up yet. */
@JsonClass(generateAdapter = true)
data class BusinessLoyaltyResponse(
    val program: LoyaltyProgramDto? = null,
    val stats: LoyaltyStatsDto? = null,
)

/** All of the program, each time. */
@JsonClass(generateAdapter = true)
data class LoyaltyProgramRequest(
    @Json(name = "is_active") val isActive: Boolean,
    @Json(name = "program_kind") val programKind: String,
    val title: String,
    @Json(name = "target_value") val targetValue: Int,
    @Json(name = "min_order_cents") val minOrderCents: Int,
    @Json(name = "reward_kind") val rewardKind: String,
    @Json(name = "reward_value") val rewardValue: Int,
    @Json(name = "reward_max_cents") val rewardMaxCents: Int? = null,
    @Json(name = "reward_expires_days") val rewardExpiresDays: Int? = null,
)

/** How far the person on the page has come; absent when signed out and for the business's own team. */
@JsonClass(generateAdapter = true)
data class LoyaltyViewerCardDto(
    @Json(name = "progress_value") val progressValue: Int = 0,
    @Json(name = "rewards_available") val rewardsAvailable: Int = 0,
    /** "3 of 9 orders". */
    @Json(name = "progress_text") val progressText: String? = null,
)

/** `loyalty_summary` on the public page, only while the punch card is on. */
@JsonClass(generateAdapter = true)
data class LoyaltySummaryDto(
    val title: String = "",
    @Json(name = "program_kind") val programKind: String? = null,
    @Json(name = "target_value") val targetValue: Int = 0,
    @Json(name = "min_order_cents") val minOrderCents: Int? = null,
    @Json(name = "reward_text") val rewardText: String? = null,
    /** "9 orders", "$100.00 spent". */
    @Json(name = "target_text") val targetText: String? = null,
    @Json(name = "min_order_text") val minOrderText: String? = null,
    /** False on a card whose business turned it off since (only in the person's own list). */
    @Json(name = "is_active") val isActive: Boolean? = null,
    @Json(name = "viewer_card") val viewerCard: LoyaltyViewerCardDto? = null,
)

/** The business a card is good at. */
@JsonClass(generateAdapter = true)
data class RewardBusinessDto(
    val id: String = "",
    val username: String? = null,
    val name: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
)

/** One of the person's punch cards (`GET /api/loyalty/mine`). */
@JsonClass(generateAdapter = true)
data class LoyaltyCardDto(
    val id: String,
    val business: RewardBusinessDto? = null,
    val program: LoyaltySummaryDto? = null,
    @Json(name = "progress_value") val progressValue: Int = 0,
    @Json(name = "rewards_available") val rewardsAvailable: Int = 0,
    @Json(name = "progress_text") val progressText: String? = null,
)

@JsonClass(generateAdapter = true)
data class LoyaltyCardsResponse(
    val cards: List<LoyaltyCardDto>? = null,
)

/** The bag's word on the punch card (`orders/preview`): where it stands, and whether a reward comes off this order. */
@JsonClass(generateAdapter = true)
data class OrderLoyaltyDto(
    val title: String? = null,
    @Json(name = "reward_text") val rewardText: String? = null,
    @Json(name = "target_text") val targetText: String? = null,
    @Json(name = "rewards_available") val rewardsAvailable: Int = 0,
    @Json(name = "progress_text") val progressText: String? = null,
    val applied: Boolean = false,
    @Json(name = "discount_cents") val discountCents: Int? = null,
    @Json(name = "discount_text") val discountText: String? = null,
    /** Why the reward asked for can't come off. */
    val error: String? = null,
    val reason: String? = null,
    /** This order, accepted and paid by card, moves the card on. */
    val earns: Boolean? = null,
)

// ---- gift cards: every key and route is absent while they are off for the person ----

/** `gift_cards` on the public page: the business sells them. */
@JsonClass(generateAdapter = true)
data class GiftCardOfferDto(
    val available: Boolean = false,
    @Json(name = "min_cents") val minCents: Int = 500,
    @Json(name = "max_cents") val maxCents: Int = 50_000,
    @Json(name = "preset_cents") val presetCents: List<Int>? = null,
    /** What it can pay for, and what comes back on it: the server's sentences, the same on every platform. */
    @Json(name = "works_text") val worksText: String? = null,
    @Json(name = "back_text") val backText: String? = null,
)

/** A gift card as its holder or buyer reads it: never its code. */
@JsonClass(generateAdapter = true)
data class GiftCardDto(
    val id: String,
    val business: RewardBusinessDto? = null,
    /** "PNT-••••-••••-7K2M". */
    @Json(name = "code_masked") val codeMasked: String? = null,
    val last4: String? = null,
    @Json(name = "initial_cents") val initialCents: Int = 0,
    @Json(name = "initial_text") val initialText: String? = null,
    @Json(name = "balance_cents") val balanceCents: Int = 0,
    @Json(name = "balance_text") val balanceText: String? = null,
    /** `pending_payment`, `active` or `depleted`. */
    val status: String = "",
    @Json(name = "recipient_name") val recipientName: String? = null,
    @Json(name = "personal_note") val personalNote: String? = null,
    /** Who gave it, by first name. */
    @Json(name = "from_name") val fromName: String? = null,
    /** An order nobody has accepted yet holds part of it, in words. */
    @Json(name = "held_note") val heldNote: String? = null,
)

@JsonClass(generateAdapter = true)
data class GiftCardsResponse(
    @Json(name = "gift_cards") val giftCards: List<GiftCardDto>? = null,
    /** Where the cards work and what comes back on them. */
    @Json(name = "about_text") val aboutText: String? = null,
    /** Null from an older server, or when it couldn't be read just now. */
    @Json(name = "low_balance") val lowBalance: GiftCardReminderDto? = null,
)

/** "Tell me when a gift card gets low": off until the person turns it on. Its words are the server's. */
@JsonClass(generateAdapter = true)
data class GiftCardReminderDto(
    val on: Boolean = false,
    val title: String = "",
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class GiftCardReminderResponse(
    @Json(name = "low_balance") val lowBalance: GiftCardReminderDto,
)

@JsonClass(generateAdapter = true)
data class GiftCardReminderRequest(
    val on: Boolean,
)

@JsonClass(generateAdapter = true)
data class GiftCardResponse(
    @Json(name = "gift_card") val giftCard: GiftCardDto,
    @Json(name = "already_claimed") val alreadyClaimed: Boolean? = null,
)

/** Body of `POST /api/businesses/:businessId/gift-cards`; one [clientRequestId] is one purchase, however often it is sent. */
@JsonClass(generateAdapter = true)
data class BuyGiftCardRequest(
    @Json(name = "amount_cents") val amountCents: Int,
    @Json(name = "client_request_id") val clientRequestId: String,
    @Json(name = "recipient_email") val recipientEmail: String? = null,
    @Json(name = "recipient_name") val recipientName: String? = null,
    @Json(name = "personal_note") val personalNote: String? = null,
    /** Where the buyer found the business, as an order carries it. */
    @Json(name = "way_in") val wayIn: String? = null,
) {
    override fun toString(): String = "BuyGiftCardRequest(amountCents=$amountCents)"
}

@JsonClass(generateAdapter = true)
data class BuyGiftCardResponse(
    @Json(name = "gift_card") val giftCard: GiftCardDto,
    val payment: OrderPaymentSheetDto? = null,
)

@JsonClass(generateAdapter = true)
data class ClaimGiftCardRequest(
    val code: String,
) {
    override fun toString(): String = "ClaimGiftCardRequest(hidden)"
}

/** The gift card on a bag (`orders/preview`): what it pays, and what stays on it. */
@JsonClass(generateAdapter = true)
data class OrderGiftCardDto(
    val applied: Boolean = false,
    @Json(name = "gift_card_id") val giftCardId: String? = null,
    val last4: String? = null,
    @Json(name = "balance_text") val balanceText: String? = null,
    @Json(name = "applied_cents") val appliedCents: Int? = null,
    @Json(name = "applied_text") val appliedText: String? = null,
    @Json(name = "remaining_balance_cents") val remainingCents: Int? = null,
    @Json(name = "remaining_balance_text") val remainingText: String? = null,
    val error: String? = null,
    val reason: String? = null,
)

/** The part of a placed order a gift card paid. */
@JsonClass(generateAdapter = true)
data class PaidByGiftCardDto(
    val last4: String? = null,
    @Json(name = "applied_cents") val appliedCents: Int? = null,
    @Json(name = "applied_text") val appliedText: String? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    @Json(name = "refunded_text") val refundedText: String? = null,
    /** Where it isn't the gift card first: how a refund goes back, in the server's words. */
    @Json(name = "refund_text") val refundText: String? = null,
)
