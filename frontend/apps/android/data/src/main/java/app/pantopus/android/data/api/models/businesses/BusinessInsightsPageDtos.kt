@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `page` of `GET /api/businesses/:id/insights`: the Insights page as the server wrote it for this reader, every card once,
 * words and numbers (docs/product/insights-2026-12-25/insights-page-build.md). The app draws it as it is and works nothing
 * out. A block or an action it doesn't know is passed over, so the server can add some later.
 */
@JsonClass(generateAdapter = true)
data class BusinessInsightsPageDto(
    /** "Last 90 days. Trends compare with the 90 days before." */
    val intro: String? = null,
    val tiles: List<InsightsTileDto> = emptyList(),
    /** In a phone's order. */
    val cards: List<InsightsCardDto> = emptyList(),
    /** "Money shows only to people the owner lets see it." */
    val foot: String? = null,
)

/** "Up 9%", and whether that is good news. */
@JsonClass(generateAdapter = true)
data class InsightsPageTrendDto(
    val text: String,
    val tone: String? = null,
)

@JsonClass(generateAdapter = true)
data class InsightsTileDto(
    val key: String,
    val label: String,
    val value: String,
    val sub: String? = null,
    val trend: InsightsPageTrendDto? = null,
    val opens: String? = null,
)

@JsonClass(generateAdapter = true)
data class InsightsCardDto(
    val key: String,
    val title: String,
    /** The server couldn't count this one in time: the card stays with a quiet line. */
    val unavailable: Boolean = false,
    val blocks: List<InsightsBlockDto> = emptyList(),
)

/** One piece of a card. [kind] says which of the rest it has. */
@JsonClass(generateAdapter = true)
data class InsightsBlockDto(
    val kind: String,
    val text: String? = null,
    val title: String? = null,
    val sub: String? = null,
    val rows: List<InsightsRowDto> = emptyList(),
    val columns: List<String> = emptyList(),
    val chips: List<InsightsChipDto> = emptyList(),
    val legend: List<String> = emptyList(),
    /** Bars: the number the axis ends at, its first and last day, and the bars. */
    val top: String? = null,
    val from: String? = null,
    val to: String? = null,
    val points: List<InsightsPointDto> = emptyList(),
    /** A button or a link. */
    val label: String? = null,
    val action: String? = null,
    @Json(name = "item_id") val itemId: String? = null,
    /** The verified homes: this person may send mail, not only look at Mail & Offers. */
    @Json(name = "can_send") val canSend: Boolean = true,
)

/** A line of `rows` ([value], [sub], [private], [trend]), of a `table` ([values]) or of the busy-hours `grid` ([levels], [spoken]). */
@JsonClass(generateAdapter = true)
data class InsightsRowDto(
    val label: String,
    val value: String? = null,
    val sub: String? = null,
    /** "Kept private": written quietly, never as a number. */
    val private: Boolean = false,
    val trend: InsightsPageTrendDto? = null,
    val values: List<InsightsCellDto> = emptyList(),
    /** From 0 (quiet) to 4 (busy); null is closed. */
    val levels: List<Int?> = emptyList(),
    val spoken: String? = null,
)

@JsonClass(generateAdapter = true)
data class InsightsCellDto(
    val text: String,
    val private: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class InsightsChipDto(
    val label: String,
    val value: String,
)

@JsonClass(generateAdapter = true)
data class InsightsPointDto(
    val label: String,
    val text: String,
    val fraction: Double = 0.0,
)

/** How often the letter about the business comes to its owner's Mail; [yours]: this person is that owner. */
@JsonClass(generateAdapter = true)
data class OwnerLetterDto(
    @Json(name = "owner_letter") val ownerLetter: String = "weekly",
    val yours: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class OwnerLetterRequest(
    @Json(name = "owner_letter") val ownerLetter: String,
)

/** What Pantopus does for the business by itself: paused or not, in the server's words. */
@JsonClass(generateAdapter = true)
data class AssistantPauseDto(
    /** Null while nothing is paused. */
    val paused: AssistantPausedDto? = null,
    val line: String,
    val question: AssistantPauseQuestionDto,
)

@JsonClass(generateAdapter = true)
data class AssistantPausedDto(
    val line: String,
)

@JsonClass(generateAdapter = true)
data class AssistantPauseQuestionDto(
    val title: String,
    val text: String,
)

/** Body for `PATCH /api/businesses/:businessId/assistant-pause`. */
@JsonClass(generateAdapter = true)
data class AssistantPauseRequest(
    val paused: Boolean,
)
