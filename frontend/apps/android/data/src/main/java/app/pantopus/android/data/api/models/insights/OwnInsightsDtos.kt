package app.pantopus.android.data.api.models.insights

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * A person's own insights as the server writes them (`backend/services/insights/page.js`): their money, and what happened
 * to a post, a Moment, a plan, a listing or a task of theirs. The app draws it and works nothing out; a card, a row, an
 * icon or a button it doesn't know is left out.
 */
@JsonClass(generateAdapter = true)
data class InsightPageResponse(val page: InsightPageDto)

@JsonClass(generateAdapter = true)
data class InsightPageDto(
    val title: String,
    val sub: String? = null,
    val tabs: List<InsightTabDto>? = null,
    val cards: List<InsightCardDto> = emptyList(),
    val footer: List<InsightFootDto> = emptyList(),
)

/** A period, or "Tasks I posted" and "Tasks I did": each is a page of its own, by its [path]. */
@JsonClass(generateAdapter = true)
data class InsightTabDto(
    val key: String,
    val label: String,
    val selected: Boolean = false,
    val path: String,
)

@JsonClass(generateAdapter = true)
data class InsightFootDto(
    val icon: String,
    val text: String,
)

@JsonClass(generateAdapter = true)
data class InsightCardDto(
    val key: String,
    val column: String = "leading",
    val icon: String? = null,
    val kicker: String? = null,
    val total: InsightTotalDto? = null,
    val title: String? = null,
    val size: String? = null,
    val body: String? = null,
    val tiles: List<InsightTileDto> = emptyList(),
    val rows: List<InsightRowDto> = emptyList(),
    val choices: List<InsightActionDto> = emptyList(),
    val note: String? = null,
    val actions: List<InsightActionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class InsightTotalDto(
    val text: String,
    val tone: String = "neutral",
)

@JsonClass(generateAdapter = true)
data class InsightTileDto(
    val label: String,
    val value: String,
)

/** `line` (a label and its value), `item` (opens another page) or `rule`. */
@JsonClass(generateAdapter = true)
data class InsightRowDto(
    val kind: String,
    val label: String? = null,
    val sub: String? = null,
    val value: String? = null,
    val action: InsightActionDto? = null,
)

@JsonClass(generateAdapter = true)
data class InsightActionDto(
    val kind: String,
    val label: String,
    val id: String? = null,
    /** `insights`: another of these pages. */
    val path: String? = null,
    /** `came`: how many people came. */
    val count: Int? = null,
    /** `see_offers`: on a `listing` or a `task`. */
    val about: String? = null,
    /** `find_tasks`: only this kind. */
    val category: String? = null,
)

/** The host's answer to "How many people came?"; a null [count] skips it, and is sent as null. */
@JsonClass(generateAdapter = true)
data class InsightCameBody(
    @Json(name = "count") val count: Int?,
)
