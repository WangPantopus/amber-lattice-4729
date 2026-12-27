@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.time.Instant
import java.time.OffsetDateTime

/*
 * A helper whom Pantopus books by itself (docs/product/deal-agent/21-hiring-hold-contract.md, section 12), behind
 * `deal_auto_hire`. Without it none of these is there, and every page is as it was. The words are the server's.
 */

/** `automatic_booking`, for the two people of the task alone: what Pantopus booked, as this one of them reads it. */
@JsonClass(generateAdapter = true)
data class AutomaticBookingDto(
    /** "I booked Alex for you", or "Pantopus booked you for Maya". */
    val title: String = "",
    val line: String? = null,
    /** The poster's: until when canceling the whole task is free. It isn't about [cancel]. */
    @Json(name = "free_line") val freeLine: String? = null,
    @Json(name = "free_until") val freeUntil: String? = null,
    /** The helper's: when they can read the address; null once they can. */
    @Json(name = "address_from") val addressFrom: String? = null,
    /** The poster's: whether they have opened it. That can begin the days after which silence counts as a yes. */
    val seen: Boolean? = null,
    val cancel: BookingCancelDto? = null,
    /** The poster's: why it was this one. */
    val why: String? = null,
    val receipt: BookingReceiptDto? = null,
    /** The helper's: "Maya hasn't opened this booking yet." */
    @Json(name = "seen_line") val seenLine: String? = null,
    /** The helper's: from when they can start; null once it is possible. */
    @Json(name = "start_from") val startFrom: String? = null,
    @Json(name = "start_line") val startLine: String? = null,
) {
    /** The helper can't begin yet, and [startLine] says from when. */
    val startIsAhead: Boolean
        get() = startFrom?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }?.isAfter(Instant.now()) == true

    /** At each of these it says something else. */
    val times: List<String> get() = listOfNotNull(freeUntil, addressFrom, startFrom)

    override fun toString(): String = "AutomaticBooking"
}

@JsonClass(generateAdapter = true)
data class BookingCancelDto(
    val label: String = "",
    /** `reopen_bidding` or `worker_release`: today's sheet for it. */
    val action: String = "",
    /** Beside the button: "Free until the work starts." */
    @Json(name = "free_line") val freeLine: String? = null,
    /** It would count as a late cancellation. */
    @Json(name = "late_line") val lateLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class BookingReceiptDto(
    val label: String = "",
    val month: HoldTextOfMonthDto? = null,
) {
    override fun toString(): String = "BookingReceipt"
}

/** `before_booking`, for the poster: what a permission that stands is waiting for. */
@JsonClass(generateAdapter = true)
data class BeforeBookingDto(
    val line: String = "",
    /** Only while it waits for their hours. */
    @Json(name = "change_hours") val changeHours: HoldChangeDto? = null,
    /** Pantopus is asking the bank: it isn't a payment that they began themself. */
    val asking: Boolean = false,
) {
    override fun toString(): String = "BeforeBooking"
}
