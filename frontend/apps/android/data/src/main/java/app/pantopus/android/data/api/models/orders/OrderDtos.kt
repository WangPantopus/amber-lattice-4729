package app.pantopus.android.data.api.models.orders

import app.pantopus.android.data.api.models.businesses.CatalogOptionCountsDto
import app.pantopus.android.data.api.models.notifications.LiveCardDto
import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.data.api.models.rewards.PaidByGiftCardDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave D: a placed order, as its buyer and as the business's team read it (wire contract §5.3).

/** The order's states, as the server writes them. */
object OrderStatus {
    const val PENDING_PAYMENT = "pending_payment"
    const val PLACED = "placed"
    const val ACCEPTED = "accepted"
    const val PREPARING = "preparing"
    const val READY = "ready"
    const val COMPLETED = "completed"
    const val DECLINED = "declined"
    const val CANCELLED = "cancelled"
    const val EXPIRED = "expired"
    const val NO_SHOW = "no_show"

    /** Nothing more happens to the order. */
    val CLOSED = setOf(COMPLETED, DECLINED, CANCELLED, EXPIRED, NO_SHOW)
}

/** How an order is paid, as the server writes it. */
object OrderPaymentMode {
    const val PREPAID = "prepaid"
    const val PAY_AT_PICKUP = "pay_at_pickup"
}

/** `pickup_proof` of an order with a code that nobody closed for a day: no word on whether it was picked up. */
private const val PICKUP_UNCONFIRMED = "unconfirmed"

/** One line of an order, priced when it was placed. */
@JsonClass(generateAdapter = true)
data class OrderItemDto(
    val id: String? = null,
    @Json(name = "catalog_item_id") val catalogItemId: String? = null,
    val name: String = "",
    val quantity: Int = 1,
    @Json(name = "unit_price_cents") val unitPriceCents: Int = 0,
    @Json(name = "modifiers_cents") val modifiersCents: Int? = null,
    /** "16 oz, Oat milk". */
    @Json(name = "modifiers_summary") val modifiersSummary: String? = null,
    /** What was chosen, so "Order again" can put the same thing back in the bag. */
    @Json(name = "modifier_option_ids") val modifierOptionIds: List<String>? = null,
    @Json(name = "line_total_cents") val lineTotalCents: Int = 0,
    @Json(name = "line_total_text") val lineTotalText: String? = null,
    @Json(name = "item_note") val itemNote: String? = null,
)

/** The business an order was placed at, as its buyer reads it. */
@JsonClass(generateAdapter = true)
data class OrderBusinessDto(
    val id: String,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    @Json(name = "location_address") val locationAddress: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "pickup_instructions") val pickupInstructions: String? = null,
)

/** An order as its buyer reads it (`GET /api/orders/:orderId`, `GET /api/orders/mine`). */
@JsonClass(generateAdapter = true)
data class BuyerOrderDto(
    val id: String,
    @Json(name = "order_number") val orderNumber: String = "",
    val status: String = "",
    /** The state in the server's words ("Waiting for Sunrise Bakery to accept"). */
    @Json(name = "status_text") val statusText: String? = null,
    @Json(name = "payment_mode") val paymentMode: String? = null,
    /** `unpaid`, `authorized`, `paid`, `released`, `refunded`, `due_at_pickup`, … and the server's words for it. */
    @Json(name = "payment_state") val paymentState: String? = null,
    @Json(name = "payment_state_text") val paymentStateText: String? = null,
    @Json(name = "fulfillment_mode") val fulfillmentMode: String? = null,
    val business: OrderBusinessDto? = null,
    val items: List<OrderItemDto>? = null,
    @Json(name = "subtotal_cents") val subtotalCents: Int = 0,
    @Json(name = "subtotal_text") val subtotalText: String? = null,
    @Json(name = "discount_cents") val discountCents: Int = 0,
    @Json(name = "discount_text") val discountText: String? = null,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "tax_text") val taxText: String? = null,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "tip_text") val tipText: String? = null,
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "total_text") val totalText: String? = null,
    /** What a row says of the money: what came back, or that nothing was charged; null on an older server. */
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "customer_note") val customerNote: String? = null,
    @Json(name = "prep_minutes") val prepMinutes: Int? = null,
    @Json(name = "ready_by_at") val readyByAt: String? = null,
    @Json(name = "accept_deadline_at") val acceptDeadlineAt: String? = null,
    @Json(name = "placed_at") val placedAt: String? = null,
    @Json(name = "accepted_at") val acceptedAt: String? = null,
    @Json(name = "ready_at") val readyAt: String? = null,
    @Json(name = "completed_at") val completedAt: String? = null,
    @Json(name = "closed_at") val closedAt: String? = null,
    @Json(name = "decline_reason") val declineReason: String? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    @Json(name = "refunded_text") val refundedText: String? = null,
    @Json(name = "can_cancel") val canCancel: Boolean? = null,
    @Json(name = "can_review") val canReview: Boolean? = null,
    /** What the review sheet sends back, only while [canReview]. */
    val review: ReviewableDto? = null,
    /** A review of it carries the "Verified paying customer" mark. */
    @Json(name = "review_paid_badge") val reviewPaidBadge: Boolean? = null,
    /** The pickup window of an order for later (Wave 1); all null on an order for now, and from an older server. */
    @Json(name = "scheduled_for_at") val scheduledForAt: String? = null,
    @Json(name = "pickup_window_end_at") val pickupWindowEndAt: String? = null,
    /** "Sun, Dec 20 · 9:00 AM – 9:15 AM", on the store's own clock. */
    @Json(name = "scheduled_pickup_text") val scheduledPickupText: String? = null,
    /** The store's clock [scheduledPickupText] is on (`America/Los_Angeles`); null on an order for now. */
    @Json(name = "pickup_timezone") val pickupTimezone: String? = null,
    /** The discount is a punch-card reward, not a coupon. */
    @Json(name = "loyalty_reward_applied") val loyaltyRewardApplied: Boolean? = null,
    /**
     * It ended without a pickup: what became of the card, the gift card and the reward that paid for it, as it stands now, in the words of
     * its notice. Null otherwise, and from an older server.
     */
    @Json(name = "ended_text") val endedText: String? = null,
    /** The part a gift card paid; null without one. */
    @Json(name = "gift_card") val giftCard: PaidByGiftCardDto? = null,
    /** What the buyer's card paid or will pay. */
    @Json(name = "amount_due_cents") val amountDueCents: Int? = null,
    @Json(name = "amount_due_text") val amountDueText: String? = null,
    /** What its card on the lock screen says; null for one never sent, and from an older server. */
    val card: LiveCardDto? = null,
    /** "Paid with Visa ending 4242", once the card was charged (`order_help`, as the two below). */
    @Json(name = "paid_with") val paidWith: String? = null,
    /** "Picked up at 7:42 AM · $6.25". */
    @Json(name = "receipt_line") val receiptLine: String? = null,
    /** "Something was wrong": what can be done, and how it stands. */
    val help: OrderHelpDto? = null,
    /** Only once a bank sent a refund back. */
    val refund: OrderRefundDto? = null,
    /** Handed over with the customer's four digits, never with a tap; null from an older server. */
    @Json(name = "pickup_code_required") val pickupCodeRequired: Boolean? = null,
    /** `code`, `none`, or `unconfirmed`: nobody typed its code or marked it for a day, so the clock closed it. */
    @Json(name = "pickup_proof") val pickupProof: String? = null,
    /** The four digits to say at the counter, once it is ready. Only on the order's own read: never kept, logged or put in a notice. */
    @Json(name = "pickup_code") val pickupCode: String? = null,
    /** The shop brings it out to the car, and whether they said they are there. Only on the order's own read, while it is open. */
    @Json(name = "car_side") val carSide: BuyerCarSideDto? = null,
    /** The shop brings it, and where it is; null for one that is picked up. */
    val delivery: OrderDeliveryDto? = null,
    val fulfillment: OrderFulfillmentDto? = null,
    /** The shop ships it, and where it is; never beside [delivery]. */
    val shipping: OrderShippingDto? = null,
    /** Sending it back: the rule it was sold under, and the return there is. */
    val returns: BuyerReturnDto? = null,
) {
    val isUnconfirmed: Boolean get() = pickupProof == PICKUP_UNCONFIRMED

    /** The shop brings or ships it: it goes to its customer and is never called a pickup. */
    val isSent: Boolean get() = delivery != null || shipping != null

    /** How many of a line are still in it. */
    fun left(item: OrderItemDto): Int = delivery?.left(item) ?: shipping?.left(item) ?: item.quantity

    val isOpen: Boolean get() = status !in OrderStatus.CLOSED
    val isPrepaid: Boolean get() = paymentMode == OrderPaymentMode.PREPAID
}

/** `GET /api/orders/:orderId`, `POST …/confirm-auth` and `POST …/cancel`. */
@JsonClass(generateAdapter = true)
data class BuyerOrderResponse(
    val order: BuyerOrderDto,
)

/** `GET /api/orders/mine`, newest first; `status` picks what is on its way or what is done. */
@JsonClass(generateAdapter = true)
data class MyOrdersResponse(
    val orders: List<BuyerOrderDto>? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
    @Json(name = "active_count") val activeCount: Int? = null,
)

/** Who placed an order, as the business reads it: a first name and nothing that finds the person. */
@JsonClass(generateAdapter = true)
data class OrderCustomerDto(
    @Json(name = "first_name") val firstName: String? = null,
    @Json(name = "is_guest") val isGuest: Boolean? = null,
    /** The buyer's home is verified ("Verified home"). */
    @Json(name = "verified_home") val verifiedHome: Boolean? = null,
    @Json(name = "past_orders_count") val pastOrdersCount: Int? = null,
)

/** Where an accepted order was also sent (Square or Shopify). */
@JsonClass(generateAdapter = true)
data class OrderExternalSyncDto(
    val provider: String? = null,
    @Json(name = "external_order_id") val externalOrderId: String? = null,
    val error: String? = null,
    /** The order ended, and somebody has to cancel it in the register too. */
    val todo: String? = null,
)

/** An order in the business's queue (`GET /api/businesses/:businessId/orders`). */
@JsonClass(generateAdapter = true)
data class BusinessOrderDto(
    val id: String,
    @Json(name = "order_number") val orderNumber: String = "",
    val status: String = "",
    /** The state in the server's words ("Waiting for Sunrise Bakery to accept"). */
    @Json(name = "status_text") val statusText: String? = null,
    @Json(name = "payment_mode") val paymentMode: String? = null,
    /** `unpaid`, `authorized`, `paid`, `released`, `refunded`, `due_at_pickup`, … and the server's words for it. */
    @Json(name = "payment_state") val paymentState: String? = null,
    @Json(name = "payment_state_text") val paymentStateText: String? = null,
    @Json(name = "fulfillment_mode") val fulfillmentMode: String? = null,
    val customer: OrderCustomerDto? = null,
    val items: List<OrderItemDto>? = null,
    @Json(name = "subtotal_cents") val subtotalCents: Int = 0,
    @Json(name = "subtotal_text") val subtotalText: String? = null,
    @Json(name = "discount_cents") val discountCents: Int = 0,
    @Json(name = "discount_text") val discountText: String? = null,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "tax_text") val taxText: String? = null,
    @Json(name = "tip_cents") val tipCents: Int = 0,
    @Json(name = "tip_text") val tipText: String? = null,
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "total_text") val totalText: String? = null,
    @Json(name = "customer_note") val customerNote: String? = null,
    @Json(name = "prep_minutes") val prepMinutes: Int? = null,
    @Json(name = "ready_by_at") val readyByAt: String? = null,
    @Json(name = "accept_deadline_at") val acceptDeadlineAt: String? = null,
    @Json(name = "placed_at") val placedAt: String? = null,
    @Json(name = "accepted_at") val acceptedAt: String? = null,
    @Json(name = "ready_at") val readyAt: String? = null,
    @Json(name = "completed_at") val completedAt: String? = null,
    @Json(name = "closed_at") val closedAt: String? = null,
    @Json(name = "decline_reason") val declineReason: String? = null,
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    @Json(name = "refunded_text") val refundedText: String? = null,
    @Json(name = "can_refund") val canRefund: Boolean? = null,
    /**
     * What this person may do now: `accept`, `decline`, `preparing`, `ready`, `completed`, `no_show`, `cancel`, `refund`; for an
     * order with a pickup code `record_payment`, `remove_payment` and `hand_over`.
     */
    @Json(name = "allowed_actions") val allowedActions: List<String>? = null,
    /** When a pay-at-pickup order nobody collected may be marked so. */
    @Json(name = "no_show_available_at") val noShowAvailableAt: String? = null,
    @Json(name = "external_sync") val externalSync: OrderExternalSyncDto? = null,
    @Json(name = "show_stripe_unlock_prompt") val showStripeUnlockPrompt: Boolean? = null,
    /** The pickup window of an order for later (Wave 1); all null on an order for now, and from an older server. */
    @Json(name = "scheduled_for_at") val scheduledForAt: String? = null,
    @Json(name = "pickup_window_end_at") val pickupWindowEndAt: String? = null,
    /** "Sun, Dec 20 · 9:00 AM – 9:15 AM", on the store's own clock. */
    @Json(name = "scheduled_pickup_text") val scheduledPickupText: String? = null,
    /** The store's clock [scheduledPickupText] is on (`America/Los_Angeles`); null on an order for now. */
    @Json(name = "pickup_timezone") val pickupTimezone: String? = null,
    /** The discount is a punch-card reward, not a coupon. */
    @Json(name = "loyalty_reward_applied") val loyaltyRewardApplied: Boolean? = null,
    /** The part a gift card paid; null without one. */
    @Json(name = "gift_card") val giftCard: PaidByGiftCardDto? = null,
    /** What the buyer's card paid or will pay. */
    @Json(name = "amount_due_cents") val amountDueCents: Int? = null,
    @Json(name = "amount_due_text") val amountDueText: String? = null,
    /** Which location it is picked up at ("Downtown, Camas"), for a business with several. */
    @Json(name = "pickup_place") val pickupPlace: String? = null,
    /** When to start making a scheduled order. */
    @Json(name = "start_prep_at") val startPrepAt: String? = null,
    /** Accepted for later: nothing to do for it yet. */
    @Json(name = "scheduled_hold") val scheduledHold: Boolean? = null,
    /** The punch-card reward the customer used on it, for who may refund. A live message leaves it out. */
    @Json(name = "reward_back") val rewardBack: RewardBackDto? = null,
    /** Its customer asks for the money back, or left a note. */
    @Json(name = "refund_ask") val refundAsk: RefundAskDto? = null,
    /** "The bank sent back $3.00 of Maya's refund. Pantopus is repaying it, so don't refund it again." */
    @Json(name = "returned_note") val returnedNote: String? = null,
    /** Handed over with the customer's four digits, which nothing here ever carries; null from an older server. */
    @Json(name = "pickup_code_required") val pickupCodeRequired: Boolean? = null,
    @Json(name = "pickup_proof") val pickupProof: String? = null,
    /** After five wrong codes: until when it can't be handed over. */
    @Json(name = "pickup_code_locked_until") val pickupCodeLockedUntil: String? = null,
    /** It goes out to a car; null for one picked up inside. */
    @Json(name = "car_side") val carSide: TicketCarSideDto? = null,
    /** The shop brings it, and where it is; null for one that is picked up. */
    val delivery: OrderDeliveryDto? = null,
    val fulfillment: OrderFulfillmentDto? = null,
    /** The shop ships it, and where it is; never beside [delivery]. */
    val shipping: OrderShippingDto? = null,
    /** Its customer wants to send something back; only for someone who may refund. A live message leaves it out. */
    @Json(name = "order_return") val orderReturn: ShopReturnDto? = null,
) {
    val isUnconfirmed: Boolean get() = pickupProof == PICKUP_UNCONFIRMED

    val isPrepaid: Boolean get() = paymentMode == OrderPaymentMode.PREPAID

    /** The shop brings or ships it: it goes to its customer and is never called a pickup. */
    val isSent: Boolean get() = delivery != null || shipping != null

    /** How many of a line are still in it. */
    fun left(item: OrderItemDto): Int = delivery?.left(item) ?: shipping?.left(item) ?: item.quantity
}

/** "Give their $5 reward back too", and what that means: for a refund of all that can still go back. */
@JsonClass(generateAdapter = true)
data class RewardBackDto(
    val title: String = "",
    val text: String = "",
    /** False once the reward has run out. */
    @Json(name = "can_give") val canGive: Boolean = false,
    /** A refund of less leaves something paid, and the line out. */
    @Json(name = "all_back_cents") val allBackCents: Int = Int.MAX_VALUE,
)

/** How many orders stand where, for the queue's tabs. */
@JsonClass(generateAdapter = true)
data class BusinessOrderCountsDto(
    val placed: Int = 0,
    @Json(name = "in_progress") val inProgress: Int = 0,
    val ready: Int = 0,
    /** Orders for later still to come; null from a server without them. */
    val scheduled: Int? = null,
    /** Orders whose customer asks for the money back; null for someone who may not refund, and from an older server. */
    @Json(name = "refund_asks") val refundAsks: Int? = null,
    /** Returns that wait for the shop; null for someone who may not refund, and from an older server. */
    @Json(name = "return_asks") val returnAsks: Int? = null,
)

/** One page of the business's queue, with the whole queue's counts and the store's settings. */
@JsonClass(generateAdapter = true)
data class BusinessOrdersResponse(
    val orders: List<BusinessOrderDto>? = null,
    val counts: BusinessOrderCountsDto? = null,
    @Json(name = "pending_orders_count") val pendingOrdersCount: Int? = null,
    @Json(name = "commerce_settings") val commerceSettings: CommerceSettingsDto? = null,
    @Json(name = "server_time") val serverTime: String? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/** What every change to an order in the queue answers. */
@JsonClass(generateAdapter = true)
data class BusinessOrderResponse(
    val order: BusinessOrderDto,
    @Json(name = "show_stripe_unlock_prompt") val showStripeUnlockPrompt: Boolean? = null,
)

/** `business:order:new` and `business:order:updated` on the business's orders room. */
@JsonClass(generateAdapter = true)
data class BusinessOrderEventDto(
    val order: BusinessOrderDto? = null,
    @Json(name = "pending_orders_count") val pendingOrdersCount: Int? = null,
)

@JsonClass(generateAdapter = true)
data class AcceptOrderRequest(
    @Json(name = "prep_minutes") val prepMinutes: Int? = null,
)

@JsonClass(generateAdapter = true)
data class OrderStatusRequest(
    val status: String,
)

/** The four digits the customer said. */
@JsonClass(generateAdapter = true)
data class HandOverRequest(
    val code: String,
)

/** Money taken at the counter, or taken off the order again. */
@JsonClass(generateAdapter = true)
data class CounterPaymentRequest(
    val paid: Boolean,
)

@JsonClass(generateAdapter = true)
data class DeclineOrderRequest(
    /** `sold_out`, `too_busy`, `closing_soon` or `other`. */
    val reason: String,
    val note: String? = null,
    /** Items to show as sold out too. */
    @Json(name = "sold_out_item_ids") val soldOutItemIds: List<String>? = null,
)

/** A refund of a paid order (`finance.manage`); a null amount is all of what is left. */
@JsonClass(generateAdapter = true)
data class RefundOrderRequest(
    @Json(name = "amount_cents") val amountCents: Int? = null,
    val reason: String? = null,
    val note: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
    /** The customer's request it answers; left out when the shop refunds by itself. */
    @Json(name = "ask_id") val askId: String? = null,
    /**
     * What the sheet showed as refunded already: when a colleague refunded since, nothing goes back (`409
     * REFUND_STATE_CHANGED`). Left out where the order didn't say it, as in a live message: missing isn't 0.
     */
    @Json(name = "expected_refunded_cents") val expectedRefundedCents: Int? = null,
    /** Whether the reward the customer used comes back too; left out where nobody was asked. */
    @Json(name = "give_reward_back") val giveRewardBack: Boolean? = null,
)

/** Sold out, or back in stock; a null count is left out, which keeps what the item tracks. */
@JsonClass(generateAdapter = true)
data class ItemStockRequest(
    @Json(name = "in_stock") val inStock: Boolean,
    @Json(name = "stock_quantity") val stockQuantity: Int? = null,
    val option: ItemOptionRef? = null,
    /** The number they saw: refused (409 `COUNT_CHANGED`) when something was sold since. */
    @Json(name = "seen_quantity") val seenQuantity: Int? = null,
)

/** One size or extra of an item, where only that is sold out or back. */
@JsonClass(generateAdapter = true)
data class ItemOptionRef(
    @Json(name = "group_id") val groupId: String,
    @Json(name = "option_id") val optionId: String,
)

/** The item as the stock switch answers it (the count is the team's only). */
@JsonClass(generateAdapter = true)
data class ItemStockDto(
    val id: String,
    val name: String? = null,
    @Json(name = "is_orderable") val isOrderable: Boolean? = null,
    @Json(name = "in_stock") val inStock: Boolean? = null,
    @Json(name = "track_inventory") val trackInventory: Boolean? = null,
    @Json(name = "stock_quantity") val stockQuantity: Int? = null,
    /** Its choices, as they are marked now; null from an older server. */
    val modifiers: List<CatalogModifierGroupDto>? = null,
    /** Only when each size is counted. */
    @Json(name = "option_counts") val optionCounts: CatalogOptionCountsDto? = null,
)

/** `POST …/catalog/items/orderable`: let people order these items, at most 500 at once. */
@JsonClass(generateAdapter = true)
data class MakeOrderableRequest(
    @Json(name = "item_ids") val itemIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class MakeOrderableResponse(
    val updated: Int = 0,
    @Json(name = "commerce_settings") val commerceSettings: CommerceSettingsDto,
)

@JsonClass(generateAdapter = true)
data class ItemStockResponse(
    val item: ItemStockDto,
)

/** `BusinessProfile.commerce_settings` as the business's team reads it. */
@JsonClass(generateAdapter = true)
data class CommerceSettingsDto(
    @Json(name = "ordering_enabled") val orderingEnabled: Boolean = false,
    @Json(name = "prepaid_enabled") val prepaidEnabled: Boolean? = null,
    @Json(name = "pay_at_pickup_enabled") val payAtPickupEnabled: Boolean? = null,
    /** What somebody must have confirmed to pay at pickup: `home` or `phone_or_home`. Null from an older server. */
    @Json(name = "pay_at_pickup_needs") val payAtPickupNeeds: String? = null,
    /** Customers don't see the street (a business that works from a home). Null from an older server. */
    @Json(name = "address_private") val addressPrivate: Boolean? = null,
    @Json(name = "pay_at_pickup_cap_cents") val payAtPickupCapCents: Int? = null,
    @Json(name = "pay_at_pickup_cap_text") val payAtPickupCapText: String? = null,
    @Json(name = "default_prep_minutes") val defaultPrepMinutes: Int? = null,
    @Json(name = "accept_timeout_minutes") val acceptTimeoutMinutes: Int? = null,
    @Json(name = "tax_rate_bps") val taxRateBps: Int? = null,
    @Json(name = "pickup_instructions") val pickupInstructions: String? = null,
    @Json(name = "pause_orders_until") val pauseOrdersUntil: String? = null,
    @Json(name = "auto_accept_prepaid") val autoAcceptPrepaid: Boolean? = null,
    @Json(name = "sms_alert_enabled") val smsAlertEnabled: Boolean? = null,
    /** This server can send the text at all. */
    @Json(name = "sms_alert_available") val smsAlertAvailable: Boolean? = null,
    /** Only for a person who may change the settings. */
    @Json(name = "sms_alert_phone_e164") val smsAlertPhone: String? = null,
    /** The business's payouts are ready, so cards can be taken. */
    @Json(name = "payout_ready") val payoutReady: Boolean? = null,
    val paused: Boolean? = null,
    /** `catalog.manage`; the tax, the card and the automatic accept also need [canEditMoney]. */
    @Json(name = "can_edit") val canEdit: Boolean? = null,
    @Json(name = "can_edit_money") val canEditMoney: Boolean? = null,
    @Json(name = "can_pause") val canPause: Boolean? = null,
    /** Pickup on a later day (Wave 1); all five are null from a server without it. */
    @Json(name = "scheduled_pickup_enabled") val scheduledPickupEnabled: Boolean? = null,
    @Json(name = "max_schedule_days") val maxScheduleDays: Int? = null,
    @Json(name = "min_schedule_lead_minutes") val minScheduleLeadMinutes: Int? = null,
    @Json(name = "slot_interval_minutes") val slotIntervalMinutes: Int? = null,
    /** Null: no limit. */
    @Json(name = "max_orders_per_slot") val maxOrdersPerSlot: Int? = null,
    /** "Stop getting requests like this" for tables; null until somebody has used it. */
    @Json(name = "table_requests_off") val tableRequestsOff: Boolean? = null,
    /** How many items on its page people can order; null from a server that doesn't say. */
    @Json(name = "orderable_items") val orderableItems: Int? = null,
    /** Items with one price that could be, as soon as the owner says so. */
    @Json(name = "items_to_turn_on") val itemsToTurnOn: Int? = null,
    /** Items whose sizes or colors have to be added first. */
    @Json(name = "items_needing_choices") val itemsNeedingChoices: Int? = null,
    /** The address of its public page, which an item's own link starts from; null while it isn't published. */
    @Json(name = "page_url") val pageUrl: String? = null,
    /** Orders are brought out to the car, and where to park; null from a server without it. */
    @Json(name = "car_side_enabled") val carSideEnabled: Boolean? = null,
    @Json(name = "car_side_instructions") val carSideInstructions: String? = null,
    /** Each location's own words, for a shop with several; null for every other, and from an older server. */
    @Json(name = "location_words") val locationWords: List<LocationWordsDto>? = null,
    /** Returns; null from an older server, and from the answer to a change. */
    val returns: ReturnSettingsDto? = null,
) {
    override fun toString(): String = "CommerceSettingsDto(orderingEnabled=$orderingEnabled)"
}

/** `PATCH …/commerce-settings`. */
@JsonClass(generateAdapter = true)
data class CommerceSettingsResponse(
    @Json(name = "commerce_settings") val commerceSettings: CommerceSettingsDto,
)
