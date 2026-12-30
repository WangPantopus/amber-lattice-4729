package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// The same work by itself or with the street. Every sum and sentence is the server's; whatever is missing isn't said.

/** Both totals with tax, as a home would pay them. Null in its place: nothing is said of a saving, nor why. */
@JsonClass(generateAdapter = true)
data class CrewDayBothWaysDto(
    @Json(name = "by_itself_cents") val byItselfCents: Int = 0,
    @Json(name = "together_cents") val togetherCents: Int = 0,
    @Json(name = "save_cents") val saveCents: Int = 0,
    /** The day goes ahead. */
    val certain: Boolean = false,
    val text: String = "",
)

/** The crew's own booking page ([kind] `book`), or a message to it that nobody has sent yet (`ask`). A tap books nothing. */
@JsonClass(generateAdapter = true)
data class CrewDayByItselfDto(
    val kind: String = "",
    val label: String = "",
    val text: String = "",
    /** The website's own path, for `book`. */
    val path: String? = null,
    /** What a message to the crew begins with. */
    val words: String = "",
    @Json(name = "business_user_id") val businessUserId: String = "",
)

/** For whoever sees money at the crew: where the comparison of one price stands. */
@JsonClass(generateAdapter = true)
data class CrewDayUsualDto(
    /** `shown`, `confirm`, `changed`, `look`, `tax_added`, `not_lower`, `not_fixed`, `gone` or `tax`. */
    val state: String = "",
    val text: String = "",
    /** `inside`, `added` or `none`, as the crew said it. */
    val tax: String? = null,
    @Json(name = "item_id") val itemId: String? = null,
)

/** What the crew says of one trip, if it likes. Nobody but people who see money at the crew ever reads it. */
@JsonClass(generateAdapter = true)
data class CrewDayTripDto(
    @Json(name = "drive_minutes") val driveMinutes: Int? = null,
    @Json(name = "setup_minutes") val setupMinutes: Int? = null,
)

/**
 * The crew's word that a catalog service is the same work ([yes]), at the price it saw. [tax] null: it hasn't said yet whether
 * tax is in that price, which the server refuses.
 */
data class CrewDaySameWork(
    val yes: Boolean,
    val priceCents: Int = 0,
    val tax: String? = null,
)

/** Whether a discount is worth it to the crew (`POST /api/crew-days/business/:id/worth`). It keeps nothing. */
@JsonClass(generateAdapter = true)
data class CrewDayWorthDto(
    val prices: List<CrewDayWorthPriceDto> = emptyList(),
    @Json(name = "homes_text") val homesText: String = "",
    val text: String = "",
    val counted: List<String> = emptyList(),
    /** What isn't known. Always said. */
    val missing: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayWorthPriceDto(
    @Json(name = "option_id") val optionId: String? = null,
    val label: String = "",
    val ways: List<CrewDayWorthWayDto> = emptyList(),
    val verdict: CrewDayVerdictDto = CrewDayVerdictDto(),
    /** What would turn it round. Only the crew does any of it. */
    val change: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayWorthWayDto(
    /** `by_itself`, `route_before` or `route_after`. */
    val key: String = "",
    @Json(name = "home_cents") val homeCents: Int = 0,
    /** Null when it can't be known. */
    @Json(name = "hour_cents") val hourCents: Int? = null,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayVerdictDto(
    /** `better`, `worse` or `unknown`. */
    val key: String = "unknown",
    val title: String = "",
    val text: String = "",
)
