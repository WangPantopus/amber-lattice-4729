@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.orders

import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.orders.commerceInstant
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/**
 * An item offered as one batch: so many of it, picked up in one window, ordered until a last moment ("24 loaves, pickup Saturday 9 to 12,
 * order until Friday noon"). The server holds every order to it; its words are the shop's clock. An item without a batch has none of this,
 * and neither has an answer from an older server.
 */
@JsonClass(generateAdapter = true)
data class ItemBatchDto(
    /** `open`; `closed` once its last moment to order has passed; `off` when the shop stopped it. */
    val state: String,
    @Json(name = "order_until") val orderUntil: String,
    @Json(name = "pickup_from") val pickupFrom: String,
    @Json(name = "pickup_until") val pickupUntil: String,
    val timezone: String? = null,
    /** "Order until Fri, Jan 1, 12:00 PM", or "Orders closed Fri, Jan 1, 12:00 PM"; null once its shop stopped it. */
    @Json(name = "order_line") val orderLine: String? = null,
    /** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM". */
    @Json(name = "pickup_line") val pickupLine: String,
    /** Where it is picked up, to the shop's own team only. */
    @Json(name = "place_id") val placeId: String? = null,
) {
    /** As it is by now: a page read before the last moment is told apart from one read after it. */
    fun stateNow(now: Instant = Instant.now()): String =
        if (state == OPEN && commerceInstant(orderUntil)?.isAfter(now) == false) CLOSED else state

    val isOpen: Boolean get() = stateNow() == OPEN

    val pickupWords: String get() = pickupLine + clockOf(timezone, pickupFrom)
    val orderWords: String get() = orderLine?.let { it + clockOf(timezone, orderUntil) }.orEmpty()

    /** "Orders closed Fri, Jan 1, 12:00 PM", also where the page still has the words from before. */
    val closedWords: String get() = orderWords.replaceFirst("Order until", "Orders closed")

    /** Whichever of the two is so by now. */
    val closedOrOpenWords: String get() = if (isOpen) orderWords else closedWords

    companion object {
        const val OPEN = "open"
        const val CLOSED = "closed"
        const val OFF = "off"
    }
}

/** " (Pacific Time)", the shop's clock [at] that time, for somebody whose phone reads another one then. */
private fun clockOf(
    timezone: String?,
    at: String?,
): String {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: return ""
    val then = commerceInstant(at) ?: return ""
    val same = zone.rules.getOffset(then) == ZoneId.systemDefault().rules.getOffset(then)
    return if (same) "" else " (${zone.getDisplayName(TextStyle.FULL, Locale.US)})"
}

/** `pickup_window` of a priced bag: there only while a batch is in it. */
@JsonClass(generateAdapter = true)
data class PickupWindowDto(
    /** When it begins; null where the things in the bag share no time. */
    val from: String? = null,
    /** The first last moment to order among them. */
    @Json(name = "order_until") val orderUntil: String? = null,
    val timezone: String? = null,
    val items: List<PickupWindowItemDto> = emptyList(),
) {
    /** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM (Pacific Time)" for this item; null when it isn't one of them. */
    fun pickupWords(itemId: String): String? =
        items.firstOrNull { it.itemId == itemId }?.pickupText?.let { "Pickup $it${clockOf(timezone, from ?: orderUntil)}" }

    /** Why there is no time to choose, for a bag of [many] different things. */
    fun noTimesWords(many: Int): String {
        if (items.size >= many) return "No pickup times are left for this."
        val name = items.singleOrNull()?.name ?: "what has its own pickup time"
        return "No pickup time fits everything in your bag. Order $name by itself."
    }

    /** Before it begins there is nothing to have as soon as possible. */
    val isAhead: Boolean get() = commerceInstant(from)?.isAfter(Instant.now()) == true
}

@JsonClass(generateAdapter = true)
data class PickupWindowItemDto(
    @Json(name = "catalog_item_id") val itemId: String,
    val name: String = "",
    /** "Sat, Jan 2, 9:00 AM – 12:00 PM". */
    @Json(name = "pickup_text") val pickupText: String? = null,
)

// ---- the shop's side ----

/** What a shop sends to offer a batch, change the one that is open, or offer it again. Days and times are the shop's clock. */
@JsonClass(generateAdapter = true)
data class ItemBatchRequest(
    /** "2027-01-02" and "09:00". */
    @Json(name = "pickup_day") val pickupDay: String,
    @Json(name = "pickup_from") val pickupFrom: String,
    @Json(name = "pickup_until") val pickupUntil: String,
    @Json(name = "order_until_day") val orderUntilDay: String,
    @Json(name = "order_until_time") val orderUntilTime: String,
    /** How many can be ordered from now on; null leaves an open batch's count as it is. */
    val count: Int? = null,
    /** For an open batch: how many were left when the shop looked, so that what was ordered since isn't given back. */
    @Json(name = "left_was") val leftWas: Int? = null,
    @Json(name = "location_id") val locationId: String? = null,
    /** The same for a tap that is sent again. */
    @Json(name = "request_id") val requestId: String? = null,
    /** The shop came by itself: Pantopus didn't ask it to. */
    val prompted: String = "none",
    /** Looks only; nothing is saved. */
    val preview: Boolean = false,
)

/** `GET`, `POST` and `DELETE …/catalog/items/:itemId/batch`. */
@JsonClass(generateAdapter = true)
data class ItemBatchResponse(
    /** Null: the item has none. */
    val batch: ItemBatchDto? = null,
    val item: BusinessCatalogManagedItemDto,
    val ordered: Int = 0,
    val orders: Int = 0,
    val left: Int? = null,
    @Json(name = "pickup_times") val pickupTimes: List<PickupSlotDto> = emptyList(),
    @Json(name = "customers_see") val customersSee: BatchSeenDto? = null,
    val notes: List<BatchNoteDto> = emptyList(),
    /** It is saved, and how it stands couldn't be read just now. */
    val partial: Boolean = false,
) {
    val isBlocked: Boolean get() = notes.any { it.isInTheWay }
}

/** As its customers read it. */
@JsonClass(generateAdapter = true)
data class BatchSeenDto(
    val name: String,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "low_stock") val lowStock: Boolean? = null,
    @Json(name = "pickup_line") val pickupLine: String? = null,
    @Json(name = "order_line") val orderLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class BatchNoteDto(
    val code: String,
    val text: String,
) {
    /** Said of every batch, whatever the shop does about it. */
    val isLimit: Boolean get() = code == "checkout" || code == "last_moment"

    /** While it stands, nobody can order the batch. */
    val isInTheWay: Boolean get() = code in IN_THE_WAY

    private companion object {
        val IN_THE_WAY = setOf("unpublished", "ordering_off", "paused", "stopped", "hidden", "uncounted", "no_times")
    }
}
