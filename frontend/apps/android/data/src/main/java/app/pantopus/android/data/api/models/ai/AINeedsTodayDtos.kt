@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.ai

import app.pantopus.android.data.api.models.away.AwayTodayDto
import app.pantopus.android.data.api.models.away.HomeClockDto
import app.pantopus.android.data.api.models.ideas.IdeaDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET /api/ai/needs-you?view=today` (docs/product/autopilot-v2/10-first-part-contract.md, section 3): the one thing that
 * needs the person, and the others in the server's order. Every sentence is the server's. [view] is missing in the old
 * answer, which the server gives while `taken_care_of` is off for the person.
 */
@JsonClass(generateAdapter = true)
data class AINeedsTodayResponse(
    val view: String? = null,
    @Json(name = "as_of") val asOf: String? = null,
    @Json(name = "time_zone") val timeZone: String? = null,
    /** `items`, `quiet` or `partial`; only `quiet` may say that nothing waits. */
    val state: String? = null,
    val lead: AINeedsTodayItemDto? = null,
    val more: List<AINeedsTodayItemDto> = emptyList(),
    @Json(name = "more_line") val moreLine: String? = null,
    /** The same line for an app that keeps another item first: it counts and names all the others. */
    @Json(name = "more_line_kept") val moreLineKept: String? = null,
    @Json(name = "page_line") val pageLine: String? = null,
    val groups: List<AINeedsTodayGroupDto> = emptyList(),
    val quiet: AICareWordsDto? = null,
    val problem: AICareWordsDto? = null,
    val elsewhere: AINeedsElsewhereDto? = null,
    @Json(name = "taking_care") val takingCare: AITakingCareLineDto? = null,
    /** "Right now", while nothing needs them (`finding_things`; 11-finding-things-contract.md, section 7). */
    val idea: IdeaDto? = null,
    /** While away (`home_while_away`): what is so at home. It never leaves the app's own screens. */
    val away: AwayTodayDto? = null,
    @Json(name = "home_clock") val homeClock: HomeClockDto? = null,
)

/** One thing that waits (section 3.1). */
@JsonClass(generateAdapter = true)
data class AINeedsTodayItemDto(
    val id: String,
    val type: String = "",
    val group: String? = null,
    val title: String = "",
    val subtitle: String? = null,
    val line: String? = null,
    val deadline: String? = null,
    /** From this moment on the item isn't shown, from a saved copy either. */
    @Json(name = "hide_after") val hideAfter: String? = null,
    val link: String? = null,
    val subject: AINeedsYouSubjectDto? = null,
    val actions: List<AINeedsActionDto> = emptyList(),
)

/** A button: [kind] is `open`, `task_done`, `still_coming` or `pickup_days`; it never carries an address to call. */
@JsonClass(generateAdapter = true)
data class AINeedsActionDto(
    val kind: String = "",
    val label: String = "",
    /** `filled` ("yes, do it") or `plain`. */
    val style: String? = null,
    val link: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "task_id") val taskId: String? = null,
    @Json(name = "plan_id") val planId: String? = null,
    val coming: Boolean? = null,
    @Json(name = "week_id") val weekId: String? = null,
    /** With `booking_new_time_yes` and `booking_new_time_no`: the time that was on the screen. */
    @Json(name = "booking_id") val bookingId: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    /** With `plan_tell_open`: `weather` or `table`, and with a table the request that fell through. */
    val about: String? = null,
    @Json(name = "request_id") val requestId: String? = null,
    /** With `plan_change`: the time to fill in, or its list of places. */
    @Json(name = "starts_at") val startsAt: String? = null,
    val place: Boolean = false,
    /** With `table_elsewhere`: what to ask another café for. */
    val at: String? = null,
    val people: Int? = null,
    /** With `table_keep`, and with "Take it for 10:00 AM": which change of the plan is meant. */
    val change: String? = null,
)

@JsonClass(generateAdapter = true)
data class AINeedsTodayGroupDto(
    val key: String,
    val title: String,
)

@JsonClass(generateAdapter = true)
data class AICareWordsDto(
    val title: String = "",
    val line: String? = null,
)

/** Things that wait and that this app can't open. */
@JsonClass(generateAdapter = true)
data class AINeedsElsewhereDto(
    val count: Int = 0,
    val line: String? = null,
)

/** "Pantopus is taking care of 3 things", under Needs you and beside the side menu's row. */
@JsonClass(generateAdapter = true)
data class AITakingCareLineDto(
    val count: Int = 0,
    val paused: Boolean = false,
    val line: String? = null,
)
