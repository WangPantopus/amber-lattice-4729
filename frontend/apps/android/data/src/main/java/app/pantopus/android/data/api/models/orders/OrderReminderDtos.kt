package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * "Remind me to order this again" (docs/product/order-again-reminder/api.md). Every request about one order answers with the
 * whole state, so a screen shows what came back and works nothing out. Dates are plain days (`YYYY-MM-DD`) where the shop is.
 */
@JsonClass(generateAdapter = true)
data class OrderReminderAnswerDto(
    /** False: nothing of it is shown. */
    val can: Boolean,
    /** How the server stood when this was read; it goes back with a choice. Null before the first one. */
    val version: String? = null,
    /** "Pause all" is on. */
    @Json(name = "everything_paused") val everythingPaused: Boolean = false,
    val offer: OrderReminderOfferDto? = null,
    val reminder: OrderReminderDto? = null,
    /** A skip or a resume left no date before the end. */
    val ended: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class OrderReminderOfferDto(
    @Json(name = "latest_end") val latestEnd: String,
    /** The first date for each choice: `firstOn["14"]["5"]`, 1 being Monday. */
    @Json(name = "first_on") val firstOn: Map<String, Map<String, String>>,
)

@JsonClass(generateAdapter = true)
data class OrderReminderDto(
    val id: String,
    @Json(name = "order_id") val orderId: String,
    @Json(name = "every_days") val everyDays: Int,
    /** 1 is Monday, 7 is Sunday. */
    val weekday: Int,
    @Json(name = "ends_on") val endsOn: String,
    /** `on` or `paused` (this one alone). */
    val state: String,
    /** Null while it is paused. */
    @Json(name = "next_on") val nextOn: String? = null,
    /** The words to show. */
    val line: String,
    @Json(name = "next_line") val nextLine: String,
    /** In the person's own list only: the shop, and what that order was ("Country loaf and 2 more"). */
    @Json(name = "shop_name") val shopName: String? = null,
    val what: String? = null,
) {
    val isPaused: Boolean get() = state == "paused"
}

/** `GET /api/orders/reorder-reminders`: the person's own, soonest first and paused ones last. */
@JsonClass(generateAdapter = true)
data class OrderReminderListDto(
    val reminders: List<OrderReminderDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class OrderReminderRequest(
    @Json(name = "every_days") val everyDays: Int,
    val weekday: Int,
    @Json(name = "ends_on") val endsOn: String,
    /** Left out before the first one, which the server takes as null. */
    val version: String?,
)

@JsonClass(generateAdapter = true)
data class OrderReminderSkipRequest(
    /** The date the person sees, so a second send skips nothing more. */
    @Json(name = "next_on") val nextOn: String,
)
