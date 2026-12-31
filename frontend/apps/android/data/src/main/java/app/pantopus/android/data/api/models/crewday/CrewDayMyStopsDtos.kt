package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * The stops a worker has coming, for a phone without a signal: which there are and what may be done at each, and nothing of whose
 * home it is, where it is or how to get in.
 */
@JsonClass(generateAdapter = true)
data class CrewDayMyStopsDto(
    /** Until when this list speaks: a home whose day begins then or later isn't touched by it. */
    @Json(name = "complete_until") val completeUntil: String = "",
    /** The business's own number; null once only stops of a day that is over are left. */
    val contact: CrewDayPhoneDto? = null,
    val stops: List<CrewDayMyStopDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayMyStopDto(
    val id: String = "",
    @Json(name = "day_id") val dayId: String = "",
    /** "Stop 3": only a name, the route may be put in another order. */
    val n: Int = 0,
    /** Pantopus's own keys: the kind of work first, then `add_ons` and `extra_work` where it is so. */
    val work: List<String> = emptyList(),
    /** `to_do`, `started`, `stopped` or `skipped`. */
    val state: String = "",
    val from: String = "",
    val until: String = "",
    /** By then nothing of it is on the phone, signal or not. */
    @Json(name = "gone_at") val goneAt: String? = null,
    /** Keys of the reasons that can stop it as it stands. */
    val stop: List<String> = emptyList(),
    /** As in [CrewDayMyStopAnswerDto]. */
    val report: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayMyStopsResponse(
    @Json(name = "my_stops") val myStops: CrewDayMyStopsDto? = null,
)

/** Whether a report of that home would be taken: `now`, `late`, `access`, `wait`, `done` or `no`. Asking leaves no trace. */
@JsonClass(generateAdapter = true)
data class CrewDayMyStopAnswerDto(
    val id: String = "",
    val mine: Boolean = false,
    val report: String = "",
)
