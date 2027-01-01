package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// "Grow my Crew Day" (`GET /api/crew-days/business/:id/grow`). Every number and sentence is the server's.

/** A step the crew can take by hand: [key] `share`, `invite`, `add_place` or `be_found`, each on the page that has it. */
@JsonClass(generateAdapter = true)
data class CrewDayGrowActionDto(
    val key: String = "",
    val label: String = "",
    val text: String? = null,
    /** The crew's own link, to share. */
    val url: String? = null,
)

/** On how many finished days it rests. */
@JsonClass(generateAdapter = true)
data class CrewDayRestsOnDto(
    val days: Int = 0,
    val text: String? = null,
)

/** What one more home would leave the crew. [assumes]: what isn't known, always said beside [text]. */
@JsonClass(generateAdapter = true)
data class CrewDayOneMoreDto(
    val text: String = "",
    @Json(name = "rests_on") val restsOn: CrewDayRestsOnDto = CrewDayRestsOnDto(),
    val counted: List<String> = emptyList(),
    val assumes: List<String> = emptyList(),
)

/** A coming day that still takes homes. */
@JsonClass(generateAdapter = true)
data class CrewDayGrowDayDto(
    val id: String = "",
    val title: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    val state: CrewDayStateDto = CrewDayStateDto(),
    @Json(name = "places_text") val placesText: String? = null,
    /** Null when the crew never said how long a home takes. */
    @Json(name = "free_text") val freeText: String? = null,
    @Json(name = "fits_text") val fitsText: String? = null,
    /** Only as a band, "5+ homes": null for one alone. */
    @Json(name = "interest_text") val interestText: String? = null,
    /** Null for whoever may not see money, and when no more homes fit. */
    @Json(name = "one_more") val oneMore: CrewDayOneMoreDto? = null,
    val actions: List<CrewDayGrowActionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayGrowDto(
    val days: List<CrewDayGrowDayDto> = emptyList(),
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
    @Json(name = "empty_text") val emptyText: String? = null,
)
