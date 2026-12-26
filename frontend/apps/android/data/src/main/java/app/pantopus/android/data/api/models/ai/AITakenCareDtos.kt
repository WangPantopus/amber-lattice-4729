@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.ai

import app.pantopus.android.data.api.models.away.AwayRowLinkDto
import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.data.api.models.deals.DealProgressDto
import app.pantopus.android.data.api.models.deals.LearningBlockDto
import app.pantopus.android.data.api.models.deals.RecapRowDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET /api/ai/taken-care-of` (docs/product/autopilot-v2/10-first-part-contract.md, section 4): what Pantopus does for the
 * person, with the page about each thing. `POST …/pause` and `POST …/resume` answer with the same page, already changed.
 */
@JsonClass(generateAdapter = true)
data class AITakenCareResponse(
    @Json(name = "as_of") val asOf: String? = null,
    val paused: AICarePausedDto? = null,
    val count: Int = 0,
    val empty: Boolean = false,
    @Json(name = "coming_up") val comingUp: List<AICareRowDto> = emptyList(),
    @Json(name = "done_today") val doneToday: List<AICareReceiptDto> = emptyList(),
    /** What was done couldn't be read: said in place of the list. */
    @Json(name = "done_problem") val doneProblem: String? = null,
    @Json(name = "has_earlier") val hasEarlier: Boolean = false,
    val off: List<AICareRowDto> = emptyList(),
    /** "Going away?" (`home_while_away`): the last row, also on an empty page; missing while that is off. */
    @Json(name = "away_row") val awayRow: AwayRowLinkDto? = null,
    /** The person can have deals (`deal_agent`): "Pause all" first asks the server what would stop. */
    val deals: Boolean? = null,
    /** With `deal_learning`: a question, a suggestion and the week behind, each of them or null. */
    val learning: LearningBlockDto? = null,
    /** "Your December", in the month after, when something was completed in it. */
    val recap: RecapRowDto? = null,
)

@JsonClass(generateAdapter = true)
data class AICarePausedDto(
    val since: String? = null,
    val line: String = "",
)

/** One thing Pantopus does. [kind] picks its picture; a kind this build doesn't know works like any other. */
@JsonClass(generateAdapter = true)
data class AICareRowDto(
    val id: String,
    val kind: String = "",
    val title: String = "",
    /** What happens next, or in Off why it stopped. */
    val line: String? = null,
    /** On a deal that is on: what was really done so far. Its owner's alone. */
    val progress: DealProgressDto? = null,
    /** On something that repeats: "Every month, until Mar 23". */
    val often: String? = null,
    /** "Shared with your home": for its owner alone. */
    @Json(name = "home_line") val homeLine: String? = null,
    /** Only on a deal that waits for this person's own decision: "Ready for approval". */
    val badge: DealBadgeDto? = null,
    /** `on`, `paused` (with everything else) or `off`. */
    val state: String? = null,
    /** On a plan's row: `dry`, `likely` (rain or snow) or null. Its picture goes by this alone, never by the words. */
    val weather: String? = null,
    val detail: AICareDetailDto? = null,
    val lately: List<AICareRunDto> = emptyList(),
    val controls: List<AICareControlDto> = emptyList(),
    /** A deal's (kinds `deal_work` and `deal_bids`): its own page is at [link]. */
    @Json(name = "deal_id") val dealId: String? = null,
    val revision: Int? = null,
    val link: String? = null,
    /** In Off: `you`, `review`, or how it came to its end (`ended`, `fulfilled`, `closed`). */
    val why: String? = null,
)

@JsonClass(generateAdapter = true)
data class AICareDetailDto(
    val sentence: String = "",
    val next: String? = null,
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class AICareRunDto(
    val at: String? = null,
    val day: String = "",
    val line: String? = null,
    val link: String? = null,
)

/** A button on a thing's page (section 4.1). A [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class AICareControlDto(
    val kind: String = "",
    val label: String = "",
    /** `plain`, `filled` or `destructive`. */
    val style: String? = null,
    val id: String? = null,
    val link: String? = null,
    /** Also on the row itself, in Off. */
    @Json(name = "on_row") val onRow: Boolean = false,
    /** The question to ask first; null: do it at once. */
    val confirm: AICareConfirmDto? = null,
    /** With `plan_tell_open`. */
    @Json(name = "plan_id") val planId: String? = null,
    val about: String? = null,
)

@JsonClass(generateAdapter = true)
data class AICareConfirmDto(
    val title: String = "",
    val body: String? = null,
    val yes: String = "",
    val no: String = "",
)

/** Something done: tapping it opens [link]; without one it isn't a button. */
@JsonClass(generateAdapter = true)
data class AICareReceiptDto(
    val id: String,
    val kind: String = "",
    val title: String = "",
    val line: String? = null,
    val at: String? = null,
    val day: String = "",
    val link: String? = null,
)

/** `GET /api/ai/taken-care-of/earlier`: [nextBefore] goes back as it is for the next page; null ends the list. */
@JsonClass(generateAdapter = true)
data class AICareEarlierResponse(
    val items: List<AICareReceiptDto> = emptyList(),
    @Json(name = "next_before") val nextBefore: String? = null,
)
