package app.pantopus.android.data.api.models.away

import app.pantopus.android.data.api.models.ai.AICareRowDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Home while you're away (`home_while_away`; docs/product/autopilot-v2/16-home-while-away-contract.md). Only the person
 * who gave the travel dates reads this: it is never kept on the phone, never logged and never handed to the assistant.
 */

@JsonClass(generateAdapter = true)
data class AwayPageDto(
    /** `none` (no dates), `ahead` or `away`. */
    val state: String = "",
    val id: String? = null,
    val title: String = "",
    val line: String? = null,
    /** The home the dates are for; null without any. */
    val home: AwayHomeDto? = null,
    val others: List<AwayOtherDto> = emptyList(),
    val rows: List<AwayRowDto> = emptyList(),
    @Json(name = "asked_line") val askedLine: String? = null,
    @Json(name = "mail_line") val mailLine: String? = null,
    val plans: List<AwayPlanDto> = emptyList(),
    /** What Pantopus would do by itself in those days. */
    @Json(name = "goes_on") val goesOn: List<AICareRowDto> = emptyList(),
    /** What was paused from here, once they are back. */
    @Json(name = "turn_on") val turnOn: AwayTurnOnDto? = null,
    @Json(name = "nothing_line") val nothingLine: String? = null,
    /** Nobody else lives there on Pantopus. */
    val alone: AwayAloneDto? = null,
    val problem: AwayProblemDto? = null,
    val actions: List<AwayActionDto> = emptyList(),
) {
    override fun toString(): String = "AwayPageDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class AwayHomeDto(
    val id: String,
    val name: String = "",
    /** "14 Alder Lane, Camas". */
    val line: String? = null,
) {
    override fun toString(): String = "AwayHomeDto(hidden)"
}

/** Dates for another home too. */
@JsonClass(generateAdapter = true)
data class AwayOtherDto(
    val id: String,
    /** "Away December 27 to January 3". */
    val title: String = "",
    /** "9 Cedar Way, Camas". */
    val line: String? = null,
    val link: String? = null,
) {
    override fun toString(): String = "AwayOtherDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class AwayRowDto(
    val id: String,
    /** `bins` or `task`. */
    val kind: String = "",
    val title: String = "",
    /** "Wednesday, March 10". */
    val day: String = "",
    /** "On Sam's list". */
    val who: String = "",
    /** Somebody really said yes, or it is done: only then a tick. */
    val ticked: Boolean = false,
    /** `covered`, `waiting`, `open` or `hidden`. */
    val state: String = "",
    /** "You can ask Sam from Sunday at 5:00 PM", where the button would be. */
    @Json(name = "ask_line") val askLine: String? = null,
    val actions: List<AwayActionDto> = emptyList(),
) {
    override fun toString(): String = "AwayRowDto(kind=$kind)"
}

/** A button; a [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class AwayActionDto(
    /** `away_ask`, `task_give`, `away_hide`, `away_show`, `take_back_ask` or `open`. */
    val kind: String = "",
    val label: String = "",
    val style: String? = null,
    val link: String? = null,
    val people: List<AwayPersonDto> = emptyList(),
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "task_id") val taskId: String? = null,
    @Json(name = "message_id") val messageId: String? = null,
    /** Said before it opens. */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class AwayPersonDto(
    @Json(name = "user_id") val userId: String,
    val name: String = "",
    /** The exact words this person gets. */
    val says: String? = null,
    /** What else to know before asking: "Sam sees which days these are." */
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class AwayPlanDto(
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
)

@JsonClass(generateAdapter = true)
data class AwayTurnOnDto(
    /** The trip they were paused for, which may not be the one the page is about. */
    val id: String? = null,
    val title: String = "",
    val rows: List<AICareRowDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class AwayAloneDto(
    val line: String = "",
    val label: String = "",
    val link: String? = null,
)

@JsonClass(generateAdapter = true)
data class AwayProblemDto(
    val title: String = "",
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class AwayTapBody(
    val id: String,
    @Json(name = "row_id") val rowId: String? = null,
    @Json(name = "user_id") val userId: String? = null,
    @Json(name = "rule_id") val ruleId: String? = null,
)

/** On Today, while away: one line about home, which only this person may see. */
@JsonClass(generateAdapter = true)
data class AwayTodayDto(
    val title: String = "",
    val line: String = "",
    val link: String? = null,
    /** Something at home is open: "You're all set" isn't said, and this line stands in its place. */
    val open: Boolean = false,
)

/** A way to the away page from Taken care of: always the same words, whether they are away or not. */
@JsonClass(generateAdapter = true)
data class AwayRowLinkDto(
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
)

/** The phone tells another time than home does. */
@JsonClass(generateAdapter = true)
data class HomeClockDto(
    @Json(name = "time_zone") val timeZone: String = "",
    /** "at home". */
    val label: String = "",
    /** "Times here are the time at home." */
    @Json(name = "times_line") val timesLine: String? = null,
)
