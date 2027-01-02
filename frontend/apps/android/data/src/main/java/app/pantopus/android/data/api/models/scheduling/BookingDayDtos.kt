package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** The last new time a business suggested for a visit, and what became of it. Until a yes, the old time stands. */
@JsonClass(generateAdapter = true)
data class AskedNewTimeDto(
    /** `asked`, `not_told`, `agreed`, `moved`, `kept`, `taken`, `unanswered` or `canceled`. */
    val state: String,
    val from: String,
    val to: String,
)

/** One visit of a day, for whoever runs the business's bookings. */
@JsonClass(generateAdapter = true)
data class DayVisitDto(
    val id: String,
    /** When it is, or was, that day. */
    @Json(name = "day_start_at") val dayStartAt: String,
    val name: String? = null,
    val phone: String? = null,
    @Json(name = "service_name") val serviceName: String? = null,
    @Json(name = "price_text") val priceText: String? = null,
    val status: String = "",
    @Json(name = "start_at") val startAt: String,
    @Json(name = "end_at") val endAt: String,
    @Json(name = "host_user_id") val hostUserId: String? = null,
    val asked: AskedNewTimeDto? = null,
    /** Its customer can be asked about another time. */
    @Json(name = "can_ask") val canAsk: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class BookingDayResponse(
    val visits: List<DayVisitDto> = emptyList(),
)

/** A new time for one of several visits, or why it has none. */
@JsonClass(generateAdapter = true)
data class SuggestedTimeDto(
    val id: String,
    @Json(name = "start_at") val startAt: String,
    @Json(name = "new_start_at") val newStartAt: String? = null,
    @Json(name = "new_end_at") val newEndAt: String? = null,
    val reason: String? = null,
    /** Another one can still be picked for it. */
    @Json(name = "can_ask") val canAsk: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class NewTimesResponse(
    val visits: List<SuggestedTimeDto> = emptyList(),
)

/** `POST /bookings/new-times`: the day, and up to 30 of its visits as they were on the screen. */
@JsonClass(generateAdapter = true)
data class NewTimesRequest(
    @Json(name = "owner_type") val ownerType: String,
    @Json(name = "owner_id") val ownerId: String,
    /** "2027-01-08". */
    val date: String,
    val tz: String,
    val visits: List<ShownVisit>,
)

/** `POST /bookings/:id/propose-reschedule`, with the visit as it was on the screen. */
@JsonClass(generateAdapter = true)
data class AskNewTimeRequest(
    @Json(name = "start_at") val startAt: String,
    val reviewed: ReviewedBooking,
)
