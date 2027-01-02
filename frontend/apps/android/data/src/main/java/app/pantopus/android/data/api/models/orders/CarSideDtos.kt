package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Pickup at the car: the shop brings the order out. "I'm here" is a tap, never a place on a map; what to look for ("Blue Subaru, by the
// door") is for the shop's team alone, and the server forgets it once the order is closed. Nothing of it is kept on the phone or logged.

/** `car_side` on the buyer's own open order, when they chose it. */
@JsonClass(generateAdapter = true)
data class BuyerCarSideDto(
    /** Where to park, in the shop's words. */
    val instructions: String? = null,
    /** It is ready, and its day has come. */
    @Json(name = "can_say_here") val canSayHere: Boolean = false,
    @Json(name = "here_at") val hereAt: String? = null,
    val word: String? = null,
) {
    override fun toString(): String = "BuyerCarSideDto(here=${hereAt != null})"
}

/** `car_side` on the shop's copy of an order that goes out to a car: who is there, and what to look for, until it is closed. */
@JsonClass(generateAdapter = true)
data class TicketCarSideDto(
    @Json(name = "here_at") val hereAt: String? = null,
    val word: String? = null,
) {
    override fun toString(): String = "TicketCarSideDto(here=${hereAt != null})"
}

/** `POST /api/orders/:orderId/here`. */
@JsonClass(generateAdapter = true)
data class CarSideWordRequest(
    val word: String,
) {
    override fun toString(): String = "CarSideWordRequest"
}
