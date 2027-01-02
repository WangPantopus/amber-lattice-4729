package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// An order the shop ships by a carrier, and what its team sets for shipping. Every key may be missing, as on an older server, and every
// word and amount that is shown is the server's. The address is the same as a delivery's, asked for by itself (OrderDeliveryDtos.kt).

/** Where a shipped order stands, as the server writes it. A state this app doesn't know reads as the order's own word. */
object ShippingState {
    /** At the shop: still to be shipped. */
    const val HERE = "here"

    /** With the carrier. */
    const val OUT = "out"

    /** It came back to the shop. */
    const val BACK = "back"
    const val LOST = "lost"
}

/**
 * `shipping` of an order, where `delivery` would stand. A guest's outline carries only [state] and [isCalledOff]; the shop's view has
 * [rev] and no [line] or [canConfirm].
 */
@JsonClass(generateAdapter = true)
data class OrderShippingDto(
    val state: String? = null,
    /** "Leaves by Tue, Jan 5". */
    @Json(name = "leaves_by_text") val leavesByText: String? = null,
    @Json(name = "is_late") val isLate: Boolean? = null,
    @Json(name = "shipped_at") val shippedAt: String? = null,
    /** `usps`, `ups`, `fedex`, `dhl` or `other`. */
    val carrier: String? = null,
    @Json(name = "carrier_name") val carrierName: String? = null,
    @Json(name = "tracking_number") val trackingNumber: String? = null,
    /** The carrier's own page; null without a number, or for another carrier. */
    @Json(name = "tracking_url") val trackingUrl: String? = null,
    /** The shop says the carrier delivered it; its customer is asked. */
    @Json(name = "said_delivered_at") val saidDeliveredAt: String? = null,
    @Json(name = "back_at") val backAt: String? = null,
    val why: String? = null,
    @Json(name = "why_text") val whyText: String? = null,
    @Json(name = "lost_at") val lostAt: String? = null,
    @Json(name = "delivered_at") val deliveredAt: String? = null,
    @Json(name = "is_called_off") val isCalledOff: Boolean? = null,
    /** What was left out of it because it wasn't there, and what became of its money. */
    @Json(name = "left_out") val leftOut: List<LeftOutDto>? = null,
    /** The buyer's one sentence about where it stands. */
    val line: String? = null,
    /** The buyer can say that it arrived. */
    @Json(name = "can_confirm") val canConfirm: Boolean? = null,
    @Json(name = "can_change_address") val canChangeAddress: Boolean? = null,
    /** The shop's own: goes back with every step as `seen`. */
    val rev: Int? = null,
    /** The shop may ask for the address. */
    @Json(name = "has_address") val hasAddress: Boolean? = null,
    @Json(name = "address_changed") val addressChanged: Boolean? = null,
    /** Said delivered, and the buyer hasn't answered: nothing more is the shop's to do. */
    @Json(name = "waits_for_buyer") val waitsForBuyer: Boolean? = null,
) {
    /** How many of a line are still in it. */
    fun left(item: OrderItemDto): Int = item.stillIn(leftOut)
}

/** How many of a line are left once what [leftOut] names is taken off. */
fun OrderItemDto.stillIn(leftOut: List<LeftOutDto>?): Int =
    (quantity - leftOut.orEmpty().flatMap { it.items.orEmpty() }.filter { it.lineId == id }.sumOf { it.quantity }).coerceAtLeast(0)

/** `POST …/orders/:orderId/shipping`. */
@JsonClass(generateAdapter = true)
data class ShippingStepRequest(
    /** `ship`, `number`, `said`, `back` or `lost`. */
    val step: String,
    /** The order's `shipping.rev` on the screen the step was taken from. */
    val seen: Int,
    val carrier: String? = null,
    val number: String? = null,
    /** Why it came back. */
    val why: String? = null,
) {
    companion object {
        const val SHIP = "ship"
        const val NUMBER = "number"
        const val SAID = "said"
        const val BACK = "back"
        const val LOST = "lost"
    }
}

/** Of the items people can order, how many the shop ships. */
@JsonClass(generateAdapter = true)
data class ShippedCountDto(
    val shipped: Int = 0,
    val orderable: Int = 0,
)

/**
 * `shipping` of the ordering settings. What was never saved carries a number to start with and stands in [unset]; what isn't right as
 * saved is null and stands in [wrong].
 */
@JsonClass(generateAdapter = true)
data class ShippingSettingsDto(
    val enabled: Boolean = false,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    /** Null, and not in [wrong]: never free. */
    @Json(name = "free_from_cents") val freeFromCents: Int? = null,
    @Json(name = "leaves_within_days") val leavesWithinDays: Int? = null,
    /** The shop's own state, the only one it ships to. */
    val state: String? = null,
    val unset: List<String> = emptyList(),
    val wrong: List<String> = emptyList(),
    /** Whether customers can have something shipped now. */
    val ships: Boolean = false,
    @Json(name = "can_turn_on") val canTurnOn: Boolean = false,
    /** Why it can't be turned on; while it is on, why customers can't get it. In words. */
    @Json(name = "why_not") val whyNot: String? = null,
    /** Null where they couldn't be counted. */
    val items: ShippedCountDto? = null,
    @Json(name = "can_choose_items") val canChooseItems: Boolean = false,
)

/** Of the ordering settings, what the shipping page needs. */
@JsonClass(generateAdapter = true)
data class ShippingSettingsOwnerDto(
    @Json(name = "can_edit") val canEdit: Boolean? = null,
    @Json(name = "can_edit_money") val canEditMoney: Boolean? = null,
    @Json(name = "tax_rate_bps") val taxRateBps: Int? = null,
    /** Null from a server without it, or where it couldn't be read. */
    val shipping: ShippingSettingsDto? = null,
)

/** `{ commerce_settings }` with its `shipping`. */
@JsonClass(generateAdapter = true)
data class ShippingSettingsResponse(
    @Json(name = "commerce_settings") val commerceSettings: ShippingSettingsOwnerDto,
)

/** [items] is null where they couldn't be counted. */
@JsonClass(generateAdapter = true)
data class ShippedItemsResponse(
    val updated: Int = 0,
    val items: ShippedCountDto? = null,
)
