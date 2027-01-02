@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// A shop's own delivery, as its team sets it: `delivery` in the ordering settings, one example order with amounts that aren't
// saved yet, and which items the shop brings.

/** A day the shop delivers, and between when: 0 is Sunday; "11:00" to "13:00". */
@JsonClass(generateAdapter = true)
data class DeliveryHoursDto(
    val day: Int,
    val from: String,
    val to: String,
)

/** Of the items people can order, how many the shop brings. */
@JsonClass(generateAdapter = true)
data class BroughtCountDto(
    val brought: Int = 0,
    val orderable: Int = 0,
)

/**
 * `delivery` of the settings. What was never saved carries a number to start with and stands in [unset]; what isn't right as saved
 * is null and stands in [wrong].
 */
@JsonClass(generateAdapter = true)
data class DeliverySettingsDto(
    val enabled: Boolean = false,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    /** Null, and not in [wrong]: never free. */
    @Json(name = "free_from_cents") val freeFromCents: Int? = null,
    @Json(name = "min_order_cents") val minOrderCents: Int? = null,
    @Json(name = "max_miles") val maxMiles: Int? = null,
    val times: List<DeliveryHoursDto>? = null,
    @Json(name = "notice_minutes") val noticeMinutes: Int? = null,
    /** Nothing leaves without its seal; null from a server that knows none. */
    val seal: Boolean? = null,
    /** Null where they couldn't be counted. */
    val items: BroughtCountDto? = null,
    @Json(name = "can_choose_items") val canChooseItems: Boolean = false,
    val unset: List<String> = emptyList(),
    val wrong: List<String> = emptyList(),
    /** Whether customers can have something delivered now. */
    val delivers: Boolean = false,
    @Json(name = "can_turn_on") val canTurnOn: Boolean = false,
    /** Why it can't be turned on; while it is on, why customers can't get it. In words. */
    @Json(name = "why_not") val whyNot: String? = null,
)

/** Of the ordering settings, what the delivery page needs. */
@JsonClass(generateAdapter = true)
data class DeliverySettingsOwnerDto(
    /** `catalog.manage`; what it costs, and whether it is on, also need [canEditMoney]. */
    @Json(name = "can_edit") val canEdit: Boolean? = null,
    @Json(name = "can_edit_money") val canEditMoney: Boolean? = null,
    @Json(name = "tax_rate_bps") val taxRateBps: Int? = null,
    /** Null from a server without it, or where it couldn't be read. */
    val delivery: DeliverySettingsDto? = null,
)

/** `{ commerce_settings }` with its `delivery`. */
@JsonClass(generateAdapter = true)
data class DeliverySettingsResponse(
    @Json(name = "commerce_settings") val commerceSettings: DeliverySettingsOwnerDto,
)

/** What a customer pays in the example. */
@JsonClass(generateAdapter = true)
data class DeliveryExampleRowsDto(
    @Json(name = "items_text") val itemsText: String,
    @Json(name = "offer_text") val offerText: String? = null,
    /** One of the two: what is charged to bring it, or to ship it. */
    @Json(name = "delivery_text") val deliveryText: String? = null,
    @Json(name = "customer_pays_text") val customerPaysText: String,
    @Json(name = "shipping_text") val shippingText: String? = null,
)

/** What the shop keeps of it: only for somebody who may see that. */
@JsonClass(generateAdapter = true)
data class DeliveryExampleKeepsDto(
    @Json(name = "pantopus_label") val pantopusLabel: String,
    @Json(name = "pantopus_text") val pantopusText: String,
    @Json(name = "card_text") val cardText: String,
    @Json(name = "you_keep_text") val youKeepText: String,
    /** One of the two, as in the rows. */
    @Json(name = "delivery_note") val deliveryNote: String? = null,
    @Json(name = "brought_note") val broughtNote: String? = null,
    @Json(name = "shipping_note") val shippingNote: String? = null,
)

/** One example order. Every amount is the server's, in words. */
@JsonClass(generateAdapter = true)
data class DeliveryExampleDto(
    @Json(name = "offer_text") val offerText: String,
    @Json(name = "counts_text") val countsText: String,
    val free: Boolean = false,
    val verdict: String,
    val note: String? = null,
    /** Null for an order that is too small to be brought. */
    val rows: DeliveryExampleRowsDto? = null,
    val keeps: DeliveryExampleKeepsDto? = null,
)

@JsonClass(generateAdapter = true)
data class DeliveryExampleResponse(
    val example: DeliveryExampleDto,
)

/** Which items the shop brings itself: [add] from now on, [remove] not any more, at most 500 each. */
@JsonClass(generateAdapter = true)
data class BroughtItemsRequest(
    val add: List<String>,
    val remove: List<String>,
)

/** [items] is null where they couldn't be counted. */
@JsonClass(generateAdapter = true)
data class BroughtItemsResponse(
    val updated: Int = 0,
    val items: BroughtCountDto? = null,
)
