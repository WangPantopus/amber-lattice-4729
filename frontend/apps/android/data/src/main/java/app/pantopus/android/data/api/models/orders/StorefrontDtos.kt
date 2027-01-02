package app.pantopus.android.data.api.models.orders

import app.pantopus.android.data.api.models.rewards.OrderGiftCardDto
import app.pantopus.android.data.api.models.rewards.OrderLoyaltyDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave D: ordering from a business's page (`backend/routes/businessOrders.js`). Amounts are the server's whole cents,
// each with the server's own words for it (`*_text`); the app never sends a price.

/** `commerce` on a business's public page: whether it takes orders now and how they are paid. Absent from an older server. */
@JsonClass(generateAdapter = true)
data class StorefrontCommerceDto(
    @Json(name = "ordering_enabled") val orderingEnabled: Boolean = false,
    @Json(name = "paused_until") val pausedUntil: String? = null,
    @Json(name = "open_for_orders_now") val openForOrdersNow: Boolean = false,
    @Json(name = "prepaid_available") val prepaidAvailable: Boolean = false,
    @Json(name = "pay_at_pickup_available") val payAtPickupAvailable: Boolean = false,
    @Json(name = "pay_at_pickup_cap_cents") val payAtPickupCapCents: Int? = null,
    @Json(name = "pay_at_pickup_cap_text") val payAtPickupCapText: String? = null,
    @Json(name = "default_prep_minutes") val defaultPrepMinutes: Int? = null,
    @Json(name = "tax_rate_bps") val taxRateBps: Int? = null,
    @Json(name = "pickup_instructions") val pickupInstructions: String? = null,
    /** It takes orders for a later day too, also while it is closed; null from a server without them (Wave 1). */
    @Json(name = "scheduled_pickup_enabled") val scheduledPickupEnabled: Boolean? = null,
    @Json(name = "max_schedule_days") val maxScheduleDays: Int? = null,
    /** How long before a chosen time it has to be ordered. */
    @Json(name = "min_schedule_lead_minutes") val minScheduleLeadMinutes: Int? = null,
    /** A card order is accepted, and charged, the moment it arrives: it can't be called off after that. */
    @Json(name = "accepts_at_once") val acceptsAtOnce: Boolean? = null,
    /** The items, or what of them can be ordered, couldn't be read this time: not a shop with nothing to sell. */
    @Json(name = "catalog_unread") val catalogUnread: Boolean? = null,
    /** The shop brings orders out to the car, and where to park; null while it doesn't. */
    @Json(name = "car_side_instructions") val carSideInstructions: String? = null,
    /** What counts at each location, only where one has words of its own; the shop's above are its main location's. */
    @Json(name = "location_words") val locationWords: List<LocationWordsDto>? = null,
    /** A line for each way beside pickup, in the server's words, while something on the page goes that way. */
    val ways: List<ShopWayDto>? = null,
)

/** `delivery` or `shipping`, and what it costs there. */
@JsonClass(generateAdapter = true)
data class ShopWayDto(
    val kind: String = "",
    val text: String = "",
)

/** One pickup window a customer can order for (`GET /api/businesses/:businessId/pickup-slots`). */
@JsonClass(generateAdapter = true)
data class PickupSlotDto(
    @Json(name = "start_at") val startAt: String = "",
    @Json(name = "end_at") val endAt: String? = null,
    /** "9:00 AM – 9:15 AM", on the store's own clock. */
    val label: String = "",
    /** False: it has all the orders it takes. */
    val available: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class PickupDayDto(
    /** `2026-12-20`, at the store. */
    val date: String = "",
    /** "Tomorrow · Sun Dec 20". */
    val label: String = "",
    val slots: List<PickupSlotDto>? = null,
)

@JsonClass(generateAdapter = true)
data class PickupSlotsResponse(
    @Json(name = "scheduled_pickup_enabled") val enabled: Boolean? = null,
    val timezone: String? = null,
    val days: List<PickupDayDto>? = null,
)

/** One choice a catalog item asks for (Size, Milk). */
@JsonClass(generateAdapter = true)
data class CatalogModifierGroupDto(
    val id: String,
    val name: String = "",
    val required: Boolean? = null,
    @Json(name = "max_select") val maxSelect: Int? = null,
    val options: List<CatalogModifierOptionDto>? = null,
)

@JsonClass(generateAdapter = true)
data class CatalogModifierOptionDto(
    val id: String,
    val name: String = "",
    @Json(name = "price_delta_cents") val priceDeltaCents: Int? = null,
    /** This one is sold out, the rest of the item isn't. Never sent with an item's form: the server keeps the mark. */
    @Json(name = "sold_out") val soldOut: Boolean? = null,
) {
    val isLeft: Boolean get() = soldOut != true
}

/** One line of a bag, as `orders/preview` and `orders` take it. */
@JsonClass(generateAdapter = true)
data class OrderLineRequest(
    @Json(name = "catalog_item_id") val catalogItemId: String,
    val quantity: Int,
    @Json(name = "modifier_option_ids") val modifierOptionIds: List<String> = emptyList(),
    @Json(name = "item_note") val itemNote: String? = null,
)

/** Body of `POST /api/businesses/:businessId/orders/preview`. */
@JsonClass(generateAdapter = true)
data class OrderPreviewRequest(
    @Json(name = "location_id") val locationId: String? = null,
    @Json(name = "fulfillment_mode") val fulfillmentMode: String = "pickup",
    @Json(name = "payment_mode") val paymentMode: String,
    val items: List<OrderLineRequest>,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "coupon_code") val couponCode: String? = null,
    @Json(name = "offer_delivery_id") val offerDeliveryId: String? = null,
    @Json(name = "way_in") val wayIn: String? = null,
    /** A slot's own `start_at` and `end_at`; left out of an order for now. */
    @Json(name = "scheduled_for_at") val scheduledForAt: String? = null,
    @Json(name = "pickup_window_end_at") val pickupWindowEndAt: String? = null,
    /** True takes a punch-card reward off; never with a coupon. */
    @Json(name = "apply_loyalty_reward") val applyLoyaltyReward: Boolean? = null,
    /** A gift card the person claimed, or the code of one they didn't: one of the two. */
    @Json(name = "gift_card_id") val giftCardId: String? = null,
    @Json(name = "gift_card_code") val giftCardCode: String? = null,
    /** The price Pantopus suggested this bag with, until something in it changes. */
    @Json(name = "seen_total_cents") val seenTotalCents: Int? = null,
    /** Only for a bag that is brought, once they chose where to. */
    val address: DeliveryAddressRequest? = null,
) {
    override fun toString(): String = "OrderPreviewRequest(hidden)"
}

/** Which ways of paying this bag has, and why pay at pickup isn't one of them. */
@JsonClass(generateAdapter = true)
data class OrderPaymentModesDto(
    val prepaid: Boolean = false,
    @Json(name = "pay_at_pickup") val payAtPickup: Boolean = false,
    @Json(name = "pay_at_pickup_cap_cents") val payAtPickupCapCents: Int? = null,
    @Json(name = "pay_at_pickup_cap_text") val payAtPickupCapText: String? = null,
    @Json(name = "pay_at_pickup_eligible") val payAtPickupEligible: Boolean? = null,
    @Json(name = "pay_at_pickup_ineligible_reason") val payAtPickupIneligibleReason: String? = null,
    /** What opens it when the person has to verify: `phone`, `home`, best first; null from an older server (a home). */
    @Json(name = "pay_at_pickup_verify_with") val verifyWith: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class OrderSelectedModifierDto(
    @Json(name = "group_id") val groupId: String? = null,
    @Json(name = "group_name") val groupName: String? = null,
    @Json(name = "option_id") val optionId: String? = null,
    @Json(name = "option_name") val optionName: String? = null,
    @Json(name = "price_delta_cents") val priceDeltaCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class OrderPreviewItemDto(
    @Json(name = "catalog_item_id") val catalogItemId: String? = null,
    val name: String? = null,
    @Json(name = "unit_price_cents") val unitPriceCents: Int = 0,
    @Json(name = "modifiers_cents") val modifiersCents: Int = 0,
    @Json(name = "selected_modifiers") val selectedModifiers: List<OrderSelectedModifierDto>? = null,
    val quantity: Int = 0,
    @Json(name = "line_total_cents") val lineTotalCents: Int = 0,
    @Json(name = "line_total_text") val lineTotalText: String? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
)

/** The coupon on a bag: applied, or why not ([error]). */
@JsonClass(generateAdapter = true)
data class OrderCouponDto(
    val applied: Boolean = false,
    @Json(name = "offer_delivery_id") val offerDeliveryId: String? = null,
    val label: String? = null,
    @Json(name = "discount_cents") val discountCents: Int? = null,
    @Json(name = "discount_text") val discountText: String? = null,
    val error: String? = null,
    /** Why it can't come off: `prepaid_only`, `min_purchase`, `expired`, … */
    val reason: String? = null,
)

/** A coupon this person or their household saved from the business (`GET /api/me/coupons`), to offer in the bag. */
@JsonClass(generateAdapter = true)
data class SavedCouponDto(
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
    @Json(name = "delivery_id") val deliveryId: String? = null,
    val label: String? = null,
    val code: String? = null,
    @Json(name = "min_purchase_text") val minPurchaseText: String? = null,
)

@JsonClass(generateAdapter = true)
data class SavedCouponsResponse(
    val coupons: List<SavedCouponDto>? = null,
)

/** What stands in the way of this order, by the same codes an order would be refused with. */
@JsonClass(generateAdapter = true)
data class OrderWarningDto(
    val code: String? = null,
    val message: String? = null,
    val details: Map<String, Any?>? = null,
)

/** What the bag costs now (`orders/preview`): the only totals a person is shown before paying. */
@JsonClass(generateAdapter = true)
data class OrderPreviewDto(
    val valid: Boolean? = null,
    @Json(name = "store_open_now") val storeOpenNow: Boolean? = null,
    @Json(name = "estimated_prep_minutes") val estimatedPrepMinutes: Int? = null,
    @Json(name = "pickup_instructions") val pickupInstructions: String? = null,
    @Json(name = "payment_modes_available") val paymentModesAvailable: OrderPaymentModesDto? = null,
    val items: List<OrderPreviewItemDto>? = null,
    val coupon: OrderCouponDto? = null,
    @Json(name = "subtotal_cents") val subtotalCents: Int = 0,
    @Json(name = "subtotal_text") val subtotalText: String? = null,
    @Json(name = "discount_cents") val discountCents: Int = 0,
    @Json(name = "discount_text") val discountText: String? = null,
    /** Null while it isn't known ([BagFulfillmentDto.taxKnown]): it is left out of the total then, and is never zero. */
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "tax_text") val taxText: String? = null,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "tip_text") val tipText: String? = null,
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "total_text") val totalText: String? = null,
    val warnings: List<OrderWarningDto>? = null,
    /** "Sun, Dec 20 · 9:00 AM – 9:15 AM" while the bag is for later. */
    @Json(name = "scheduled_pickup_text") val scheduledPickupText: String? = null,
    /** The store's punch card; null where there is none. */
    val loyalty: OrderLoyaltyDto? = null,
    /** The gift card sent with the bag; null when none was, and while gift cards are off. */
    @Json(name = "gift_card") val giftCard: OrderGiftCardDto? = null,
    /** What the buyer's card pays: the total less a gift card; null from an older server. */
    @Json(name = "amount_due_cents") val amountDueCents: Int? = null,
    @Json(name = "amount_due_text") val amountDueText: String? = null,
    /** The price moved since it was suggested: "Your ginger bowl is $13.90 now". */
    val changed: OrderPriceChangeDto? = null,
    /** "You can cancel until they accept.", for a bag Pantopus suggested. */
    @Json(name = "cancel_line") val cancelLine: String? = null,
    /** What happens with their money, until when the shop answers and whether they can cancel; null from an older server. */
    @Json(name = "before_you_pay") val beforeYouPay: OrderBeforeYouPayDto? = null,
    /** Only while a batch is in the bag: when all of it can be picked up. */
    @Json(name = "pickup_window") val pickupWindow: PickupWindowDto? = null,
    /** Only for a bag that is to be brought. */
    val fulfillment: BagFulfillmentDto? = null,
    /** Only at a shop that brings orders: picking this bag up, and having it brought. */
    @Json(name = "fulfillment_options") val ways: List<FulfillmentOptionDto>? = null,
    /** Whether this bag can be sent back, said before it is bought. */
    val returns: ReturnRuleDto? = null,
)

/** The server's words beside the bag's button. */
@JsonClass(generateAdapter = true)
data class OrderBeforeYouPayDto(
    val bag: String? = null,
)

@JsonClass(generateAdapter = true)
data class OrderPriceChangeDto(
    val title: String,
    /** "It was $12.40 when we found it." */
    val line: String? = null,
)

/** Body of `POST /api/businesses/:businessId/orders`: the preview's bag, the total the person saw, and one id per order. */
@JsonClass(generateAdapter = true)
data class CreateOrderRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
    @Json(name = "expected_total_cents") val expectedTotalCents: Int? = null,
    @Json(name = "customer_note") val customerNote: String? = null,
    @Json(name = "location_id") val locationId: String? = null,
    @Json(name = "fulfillment_mode") val fulfillmentMode: String = "pickup",
    @Json(name = "payment_mode") val paymentMode: String,
    val items: List<OrderLineRequest>,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "coupon_code") val couponCode: String? = null,
    @Json(name = "offer_delivery_id") val offerDeliveryId: String? = null,
    @Json(name = "way_in") val wayIn: String? = null,
    /** The server's word that it showed them the business that way, one a place ([app.pantopus.android.data.orders.ShownMarks]). */
    @Json(name = "origin_mark") val originMarks: List<String>? = null,
    @Json(name = "scheduled_for_at") val scheduledForAt: String? = null,
    @Json(name = "pickup_window_end_at") val pickupWindowEndAt: String? = null,
    @Json(name = "apply_loyalty_reward") val applyLoyaltyReward: Boolean? = null,
    @Json(name = "gift_card_id") val giftCardId: String? = null,
    @Json(name = "gift_card_code") val giftCardCode: String? = null,
    /** With a gift card: what the buyer's card was last shown to pay, so one that pays less now is refused. */
    @Json(name = "expected_amount_due_cents") val expectedAmountDueCents: Int? = null,
    val address: DeliveryAddressRequest? = null,
) {
    override fun toString(): String = "CreateOrderRequest(hidden)"
}

/** What the card sheet needs for a prepaid order. The secrets are used once and never kept or logged. */
@JsonClass(generateAdapter = true)
data class OrderPaymentSheetDto(
    @Json(name = "payment_intent_client_secret") val clientSecret: String? = null,
    @Json(name = "ephemeral_key_secret") val ephemeralKeySecret: String? = null,
    @Json(name = "stripe_customer_id") val stripeCustomerId: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
) {
    override fun toString(): String = "OrderPaymentSheetDto(hidden)"
}

/** `POST …/orders`: the order, and the card sheet for a prepaid one (null for pay at pickup). */
@JsonClass(generateAdapter = true)
data class CreateOrderResponse(
    val order: BuyerOrderDto,
    val payment: OrderPaymentSheetDto? = null,
)
