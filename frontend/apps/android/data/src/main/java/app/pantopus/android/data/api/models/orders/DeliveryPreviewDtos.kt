package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Where a bag goes. Sent with the bag it is priced or ordered for and nowhere else: never kept on the phone, and printed, in a log or a
 * crash report, it says nothing.
 */
@JsonClass(generateAdapter = true)
data class DeliveryAddressRequest(
    val recipient: String,
    val street: String,
    val unit: String? = null,
    val city: String,
    val state: String,
    val zip: String,
    val phone: String? = null,
    @Json(name = "way_in") val wayIn: String? = null,
) {
    override fun toString(): String = "DeliveryAddressRequest(hidden)"
}

/** A time the shop brings orders in, and until when an order for it can be placed. */
@JsonClass(generateAdapter = true)
data class DeliverySlotDto(
    @Json(name = "scheduled_for_at") val startAt: String,
    @Json(name = "pickup_window_end_at") val endAt: String,
    /** "Sat, Jan 2 · 11:00 AM–1:00 PM", in the shop's own time. */
    val text: String,
    /** "Thu, Dec 31 at 12:00 PM". */
    @Json(name = "order_by_text") val orderByText: String? = null,
)

/** One way to get this very bag (`pickup`, `local_delivery`, `shipping`), and what it comes to that way. */
@JsonClass(generateAdapter = true)
data class FulfillmentOptionDto(
    val mode: String,
    @Json(name = "total_text") val totalText: String,
    @Json(name = "tax_known") val taxKnown: Boolean = false,
    /** Why not this bag. */
    val reason: String? = null,
    @Json(name = "min_order_cents") val minOrderCents: Int? = null,
    @Json(name = "to_minimum_cents") val toMinimumCents: Int? = null,
    /** What of the bag the shop doesn't bring. */
    @Json(name = "blocked_item_ids") val blockedItemIds: List<String>? = null,
    /** Shipping: "Leaves within 2 business days". */
    @Json(name = "leaves_text") val leavesText: String? = null,
)

/** The delivery or shipping of a bag that was priced for one. Shipping has no [times] and no smallest order. */
@JsonClass(generateAdapter = true)
data class BagFulfillmentDto(
    /** `local_delivery` or `shipping`. */
    val mode: String? = null,
    /** Why it can't be brought; null while nothing stands in the way. */
    val reason: String? = null,
    /** "Free", or "$6.00". */
    @Json(name = "fee_text") val feeText: String? = null,
    @Json(name = "is_free") val isFree: Boolean = false,
    /** The shop brings it for nothing from here on; null where it never does. */
    @Json(name = "free_from_cents") val freeFromCents: Int? = null,
    @Json(name = "remaining_cents") val remainingCents: Int? = null,
    @Json(name = "remaining_text") val remainingText: String? = null,
    @Json(name = "min_order_cents") val minOrderCents: Int? = null,
    @Json(name = "to_minimum_cents") val toMinimumCents: Int? = null,
    @Json(name = "max_miles") val maxMiles: Int? = null,
    @Json(name = "blocked_item_ids") val blockedItemIds: List<String>? = null,
    /** False: the tax isn't in the total yet, and nobody says it is zero. */
    @Json(name = "tax_known") val taxKnown: Boolean = false,
    val times: List<DeliverySlotDto>? = null,
    /** Shipping: what the items count as toward free shipping, and the big items with their own charge. */
    @Json(name = "eligible_cents") val eligibleCents: Int? = null,
    @Json(name = "big_items") val bigItems: List<BigItemDto>? = null,
    @Json(name = "leaves_text") val leavesText: String? = null,
)

/** What an item's page says of being shipped, only while the shop really ships it. */
@JsonClass(generateAdapter = true)
data class ItemShippingDto(
    /** "$5.00", or "Free". */
    @Json(name = "fee_text") val feeText: String? = null,
    @Json(name = "is_free") val isFree: Boolean = false,
    /** "Leaves within 2 business days, only within WA · Free from $50.00". */
    val text: String? = null,
)

/** What an item's page says of its delivery, only while the shop really delivers and brings it. */
@JsonClass(generateAdapter = true)
data class ItemDeliveryDto(
    /** "$5.00", or "Free". */
    @Json(name = "fee_text") val feeText: String? = null,
    @Json(name = "is_free") val isFree: Boolean = false,
    @Json(name = "free_from_text") val freeFromText: String? = null,
    @Json(name = "min_order_text") val minOrderText: String? = null,
    /** The first time it can come. */
    val next: ItemDeliveryTimeDto? = null,
)

/** [text]: "Sat, Jan 2 · 11:00 AM–1:00 PM", on the shop's clock; [orderBy]: until when it can be ordered for then. */
@JsonClass(generateAdapter = true)
data class ItemDeliveryTimeDto(
    val text: String? = null,
    val timezone: String? = null,
    @Json(name = "scheduled_for_at") val startAt: String? = null,
    @Json(name = "order_by") val orderBy: String? = null,
)
