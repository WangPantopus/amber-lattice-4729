package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** What a crew fills in where it offers packages of a kind of work. Every label and question comes from the server. */
@JsonClass(generateAdapter = true)
data class CrewDayPackagesDto(
    val on: Boolean = false,
    val packages: List<CrewDayPackageNameDto> = emptyList(),
    val other: CrewDayPackageOtherDto? = null,
    val can: List<CrewDayPackageAskDto> = emptyList(),
    @Json(name = "covered_ask") val coveredAsk: String? = null,
    @Json(name = "tax_text") val taxText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPackageNameDto(
    @Json(name = "package") val pack: String,
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayPackageOtherDto(
    val label: String = "",
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayPackageAskDto(
    val key: String,
    val ask: String = "",
)
