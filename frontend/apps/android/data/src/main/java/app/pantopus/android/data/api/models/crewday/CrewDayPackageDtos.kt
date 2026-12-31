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

/** What a home is asked where the crew sends packages, and what this person answered before for a home of theirs. */
@JsonClass(generateAdapter = true)
data class CrewDayQuestionsDto(
    val questions: List<CrewDayHomeQuestionDto> = emptyList(),
    val said: List<CrewDaySaidDto> = emptyList(),
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayHomeQuestionDto(
    val key: String,
    val ask: String = "",
    val options: List<CrewDayAnswerDto> = emptyList(),
)

/** [value] is a number, a word or yes/no; "Not sure" is no value and is offered under every question by the app. */
@JsonClass(generateAdapter = true)
data class CrewDayAnswerDto(
    val value: Any? = null,
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDaySaidDto(
    @Json(name = "home_id") val homeId: String = "",
    val answers: Map<String, Any?> = emptyMap(),
)

/** What the answers come to: `ask`, `standard`, `extended`, `estimate` or `no`; an unknown word reads like `ask`. */
@JsonClass(generateAdapter = true)
data class CrewDayPackageFitDto(
    val outcome: String = "",
    @Json(name = "option_id") val optionId: String? = null,
    val missing: List<String>? = null,
    val reasons: List<String>? = null,
    val text: String? = null,
)

/** The package a visit was priced by, and what was answered about the home. */
@JsonClass(generateAdapter = true)
data class CrewDayPackageDto(
    val label: String = "",
    val answers: List<CrewDayAnsweredDto> = emptyList(),
    val reasons: List<String> = emptyList(),
    /** For who is on the route, from the reservation until the work is reported: the questions to check again. */
    val questions: List<CrewDayHomeQuestionDto> = emptyList(),
)

/** What the answers the crew found give. Nothing is written by asking; [text] says what to do in every case. */
@JsonClass(generateAdapter = true)
data class CrewDayScopeDto(
    /** `ask`, `standard`, `extended`, `estimate` or `no`. */
    val outcome: String = "",
    val label: String? = null,
    /** The package the visit was booked with. */
    val same: Boolean = false,
    /** Only for who may read prices, and only when the found package costs more. */
    @Json(name = "more_cents") val moreCents: Int? = null,
    @Json(name = "more_minutes") val moreMinutes: Int? = null,
    val reasons: List<String>? = null,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayAnsweredDto(
    val key: String = "",
    val ask: String = "",
    val value: Any? = null,
    val label: String = "",
)

/** A photo the report needs one of: `before`, `after`, `haul`. */
@JsonClass(generateAdapter = true)
data class CrewDayProofKeyDto(
    val key: String = "",
    val label: String = "",
)

/** The photos shown for one of those, as they are read back. */
@JsonClass(generateAdapter = true)
data class CrewDayProofDto(
    val key: String = "",
    val label: String = "",
    val photos: List<CrewDayPhotoDto> = emptyList(),
)
