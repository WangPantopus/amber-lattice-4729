package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * The walk-in line of a shop at one of its places, for the team members who manage its bookings. The texts are shown as they
 * come: the line's day and clock are the place's own.
 */
@JsonClass(generateAdapter = true)
data class WalkInLineDto(
    val place: LinePlaceDto,
    val places: List<LinePlaceDto>,
    @Json(name = "day_text") val dayText: String,
    @Json(name = "now_text") val nowText: String,
    val open: Boolean,
    val waiting: Int,
    /** "3 waiting, about 25 min" */
    val headline: String,
    val wait: LineWaitDto,
    @Json(name = "with") val served: List<LineVisitDto>,
    val people: List<LinePersonDto>,
    val services: List<LineServiceDto>,
)

@JsonClass(generateAdapter = true)
data class LinePlaceDto(
    val id: String,
    val name: String,
)

@JsonClass(generateAdapter = true)
data class LineWaitDto(
    /** Null: no time is left today. */
    val minutes: Int? = null,
    @Json(name = "set_by_shop") val setByShop: Boolean,
)

/** Somebody who is being served now. */
@JsonClass(generateAdapter = true)
data class LineVisitDto(
    @Json(name = "booking_id") val bookingId: String,
    val host: String? = null,
    val name: String,
    @Json(name = "since_text") val sinceText: String,
)

@JsonClass(generateAdapter = true)
data class LinePersonDto(
    val id: String,
    /** Where they stand; sent back with "Skip". */
    @Json(name = "line_at") val lineAt: String,
    val number: Int,
    val name: String,
    val service: String? = null,
    @Json(name = "joined_text") val joinedText: String,
    /** "here"; a word this app doesn't know shows nothing. */
    val state: String? = null,
)

/** A service somebody can wait for here. */
@JsonClass(generateAdapter = true)
data class LineServiceDto(
    val id: String,
    val name: String,
    val minutes: Int,
)
