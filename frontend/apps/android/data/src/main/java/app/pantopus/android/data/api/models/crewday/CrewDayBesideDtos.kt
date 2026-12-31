package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** A street's running offers side by side, in the server's order and words: what differs, and once what is the same. */
@JsonClass(generateAdapter = true)
data class CrewDayBesideDto(
    val text: String = "",
    val offers: List<CrewDayBesideOfferDto> = emptyList(),
    val differs: List<CrewDayBesideRowDto> = emptyList(),
    val same: List<CrewDayBesideSameDto> = emptyList(),
    /** That the crews' lists are in their own words. */
    @Json(name = "words_text") val wordsText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayBesideOfferDto(
    val id: String = "",
    /** Its crew. */
    val name: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayBesideRowDto(
    val key: String = "",
    val label: String = "",
    val values: List<CrewDayBesideValueDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayBesideValueDto(
    @Json(name = "offer_id") val offerId: String = "",
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayBesideSameDto(
    val key: String = "",
    val label: String = "",
    val text: String = "",
)
