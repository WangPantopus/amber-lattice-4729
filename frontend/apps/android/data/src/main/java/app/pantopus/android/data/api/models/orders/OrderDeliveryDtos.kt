package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// An order the shop brings itself, after it was placed: where it is, what bringing it costs, and where it goes. The address is asked for by
// itself, is never kept on the phone, and printed, in a log or a crash report it says nothing.

/** Where an order that is brought stands, as the server writes it. */
object DeliveryState {
    /** At the shop: still to be brought. */
    const val HERE = "here"
    const val OUT = "out"

    /** It came back to the shop. */
    const val BACK = "back"
}

/** They came for it at the shop after all. */
private const val COLLECTED = "collected"

/** What is said of the photo at the door without asking for it: never where it was taken. */
@JsonClass(generateAdapter = true)
data class DeliveryProofDto(
    /** When the server got it. */
    val at: String? = null,
    /** The phone's own time, for one that waited for a connection. */
    @Json(name = "taken_at") val takenAt: String? = null,
    val source: String? = null,
    /** "At the address", "Place not shared": the server's words; none for an upload. */
    @Json(name = "near_text") val nearText: String? = null,
) {
    /** Chosen from a computer's files, so nobody knows when or where it was taken. */
    val isUpload: Boolean get() = source != CAMERA

    companion object {
        const val CAMERA = "camera"
    }
}

/** The photo itself, by a link that ends after ten minutes: asked for on a tap, each time anew, and never kept. */
@JsonClass(generateAdapter = true)
data class DeliveryPhotoDto(
    val at: String? = null,
    @Json(name = "taken_at") val takenAt: String? = null,
    val source: String? = null,
    @Json(name = "near_text") val nearText: String? = null,
    @Json(name = "photo_url") val photoUrl: String,
    /** Where it was taken, for the buyer alone. */
    val place: DeliveryPlaceDto? = null,
) {
    val proof: DeliveryProofDto get() = DeliveryProofDto(at, takenAt, source, nearText)

    override fun toString(): String = "DeliveryPhotoDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class DeliveryPlaceDto(
    val latitude: Double,
    val longitude: Double,
) {
    override fun toString(): String = "DeliveryPlaceDto(hidden)"
}

/** `delivery` on an order, for its buyer and for the shop; each side reads its own keys. Null for an order that is picked up. */
@JsonClass(generateAdapter = true)
data class OrderDeliveryDto(
    val state: String = DeliveryState.HERE,
    @Json(name = "left_at") val leftAt: String? = null,
    @Json(name = "back_at") val backAt: String? = null,
    /** "Nobody was there". */
    @Json(name = "why_text") val whyText: String? = null,
    val how: String? = null,
    /** "Left at the door". */
    @Json(name = "how_text") val howText: String? = null,
    @Json(name = "delivered_at") val deliveredAt: String? = null,
    @Json(name = "is_late") val isLate: Boolean = false,
    /** It is being cancelled at this moment: nobody brings it any more. */
    @Json(name = "is_called_off") val isCalledOff: Boolean = false,
    @Json(name = "left_out") val leftOut: List<LeftOutDto>? = null,
    /** The photo it was left at the door with; the buyer hears of it once it is delivered. */
    val proof: DeliveryProofDto? = null,
    /** What was packed, and the number it was sealed with; the buyer hears of it once it is delivered. */
    val seal: OrderSealDto? = null,
    /** For the buyer: what to know or do now, in the server's words. */
    val line: String? = null,
    @Json(name = "can_change_address") val canChangeAddress: Boolean = false,
    /** For the shop: how many steps it has taken. Goes back with the next one, so that an old screen changes nothing. */
    val rev: Int = 0,
    /** How often it left: a photo at the door is of one trip. */
    val trips: Int = 0,
    /** Who has it, or had it last. */
    val by: DeliveryPersonDto? = null,
    @Json(name = "has_address") val hasAddress: Boolean = false,
    /** The customer changed where it goes, and nobody has left with it since. */
    @Json(name = "address_changed") val isAddressChanged: Boolean = false,
    /** Cancelled while somebody had it with them. */
    @Json(name = "to_bring_back") val isToBringBack: Boolean = false,
    /** This shop seals what it brings, and this one can't leave yet. */
    @Json(name = "needs_seal") val needsSeal: Boolean = false,
) {
    val isCollected: Boolean get() = how == COLLECTED

    /** How many of a line are still to be brought. */
    fun left(item: OrderItemDto): Int =
        (item.quantity - leftOut.orEmpty().flatMap { it.items.orEmpty() }.filter { it.lineId == item.id }.sumOf { it.quantity })
            .coerceAtLeast(0)
}

/** What isn't in it, and what became of its money ("$7.99 back"). */
@JsonClass(generateAdapter = true)
data class LeftOutDto(
    val items: List<LeftOutItemDto>? = null,
    val text: String? = null,
) {
    /** "1 × Wildflower honey, 2 × Jam". */
    val words: String get() = items.orEmpty().joinToString(", ") { "${it.quantity} × ${it.name}" }
}

@JsonClass(generateAdapter = true)
data class LeftOutItemDto(
    @Json(name = "line_id") val lineId: String = "",
    val name: String = "",
    val quantity: Int = 0,
)

@JsonClass(generateAdapter = true)
data class DeliveryPersonDto(
    val id: String,
    @Json(name = "first_name") val firstName: String? = null,
    @Json(name = "is_you") val isYou: Boolean = false,
)

/** What bringing an order cost, as it was placed; each amount and word is the server's. */
@JsonClass(generateAdapter = true)
data class OrderFulfillmentDto(
    val mode: String = "",
    /** "Delivery". */
    val label: String? = null,
    /** "$5.00", or "Free". */
    @Json(name = "fee_text") val feeText: String? = null,
    @Json(name = "big_items") val bigItems: List<BigItemDto>? = null,
) {
    /** A pickup costs nothing extra, and says nothing of it. */
    val isBrought: Boolean get() = mode != "pickup"
}

@JsonClass(generateAdapter = true)
data class BigItemDto(
    val name: String? = null,
    /** "Big item: Garden bed kit". */
    val label: String? = null,
    @Json(name = "charge_text") val chargeText: String = "",
)

/** Where an order goes. In memory for as long as it is on the screen, and nowhere else. */
@JsonClass(generateAdapter = true)
data class OrderAddressDto(
    val recipient: String = "",
    val street: String = "",
    val unit: String? = null,
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    val phone: String? = null,
    /** How to get in, or where to leave it. */
    @Json(name = "way_in") val wayIn: String? = null,
) {
    /** "2417 Cedar Hollow Lane, Unit B". */
    val streetLine: String get() = listOfNotNull(street, unit?.takeIf { it.isNotBlank() }).joinToString(", ")

    /** "Camas, WA 98607". */
    val cityLine: String get() = "$city, $state $zip"

    override fun toString(): String = "OrderAddressDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class OrderAddressResponse(
    /** Null once it was removed, or while this person may not see it. */
    val address: OrderAddressDto? = null,
    @Json(name = "removed_at") val removedAt: String? = null,
)

/** `POST …/orders/:orderId/delivery`. */
@JsonClass(generateAdapter = true)
data class DeliveryStepRequest(
    /** `leave`, `hand_on`, `back` or `done`. */
    val step: String,
    /** The order's `rev` on the screen the step was taken from. */
    val seen: Int,
    /** Who has it from now on; null for whoever asks. */
    val by: String? = null,
    /** Why it came back; `not_left`: that it left was a slip. */
    val why: String? = null,
    /** `handed`, `at_door` or `collected`. */
    val how: String? = null,
    /** How the seal is at the door, for one that has one: [UNBROKEN] or [BROKEN], which is no failure. */
    val seal: String? = null,
) {
    companion object {
        const val LEAVE = "leave"
        const val HAND_ON = "hand_on"
        const val BACK = "back"
        const val DONE = "done"
        const val NOT_LEFT = "not_left"
        const val COLLECTED = "collected"
        const val AT_DOOR = "at_door"
        const val HANDED = "handed"
        const val UNBROKEN = "unbroken"
        const val BROKEN = "broken"
    }
}

/** Who on the team can bring an order. */
@JsonClass(generateAdapter = true)
data class DeliveryPeopleResponse(
    val people: List<DeliveryPersonDto>? = null,
)

/** `POST …/orders/:orderId/left-out`: what isn't in it. The same [requestId] finishes the same one. */
@JsonClass(generateAdapter = true)
data class LeaveOutRequest(
    val items: List<LeaveOutLine>,
    @Json(name = "client_request_id") val requestId: String,
    /** How often something was left out by what the screen showed: refused where a colleague did so meanwhile. */
    @Json(name = "seen_left_out") val seenLeftOut: Int,
    /** Only asked what it comes to: nothing is written, and nothing goes back. */
    @Json(name = "preview") val isPreview: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class LeaveOutLine(
    val id: String,
    val quantity: Int,
)

/** What was, or would be, given back for it. */
@JsonClass(generateAdapter = true)
data class LeaveOutRefundDto(
    val status: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
    @Json(name = "amount_text") val amountText: String = "",
    /** Why it didn't go back. */
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class LeaveOutResponse(
    val order: BusinessOrderDto,
    val refund: LeaveOutRefundDto? = null,
)

/** The answer to a preview: only its amount is read. */
@JsonClass(generateAdapter = true)
data class LeaveOutPreviewResponse(
    val refund: LeaveOutRefundDto,
)
