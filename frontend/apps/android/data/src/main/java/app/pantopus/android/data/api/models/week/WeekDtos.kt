package app.pantopus.android.data.api.models.week

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * "Your week" (`your_week`; docs/product/autopilot-v2/12-your-week-contract.md, sections 5 and 6): a few jobs for the
 * house, and what sends a message, one at a time. Every row, reason and word is the server's.
 */

/** `GET /api/ai/week`, and the answer to every tap on it. */
@JsonClass(generateAdapter = true)
data class WeekDto(
    /** `ready`, `thin`, `early`, `over`, `paused` or `set`. */
    val state: String,
    /** Sent back with every action. */
    val id: String? = null,
    val title: String? = null,
    /** "March 1 to 7". */
    val line: String? = null,
    /** From then on it isn't shown, even from a kept copy. */
    @Json(name = "closes_at") val closesAt: String? = null,
    val days: List<WeekDayDto> = emptyList(),
    val house: WeekHouseDto? = null,
    /** Who was asked this week and hasn't answered yet; in every state, also beside [end]. */
    val asked: List<WeekAskedDto> = emptyList(),
    /** In the order to ask them, one at a time. */
    val questions: List<WeekQuestionDto> = emptyList(),
    @Json(name = "questions_line") val questionsLine: String? = null,
    /** Something couldn't be read, so something may be missing. */
    val problem: WeekWordsDto? = null,
    /** With every state but `ready`: the page's words. */
    val end: WeekWordsDto? = null,
)

@JsonClass(generateAdapter = true)
data class WeekAskedDto(
    val id: String,
    /** "Sam has been asked". */
    val title: String = "",
    /** "The bins on Wednesday are still yours unless Sam says yes by Tuesday at 6:00 PM." */
    val line: String? = null,
    val link: String? = null,
)

@JsonClass(generateAdapter = true)
data class WeekWordsDto(
    val title: String = "",
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class WeekDayDto(
    val date: String,
    val label: String = "",
    /** Null: no forecast. */
    val high: Int? = null,
    val condition: String? = null,
    val has: List<WeekThingDto> = emptyList(),
)

/** One of the person's own plans, or a task of the household. */
@JsonClass(generateAdapter = true)
data class WeekThingDto(
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
)

@JsonClass(generateAdapter = true)
data class WeekHouseDto(
    val title: String = "",
    val rows: List<WeekRowDto> = emptyList(),
    /** "Sam will see these too."; null for someone who lives alone. */
    @Json(name = "seen_by") val seenBy: String? = null,
    val added: WeekAddedDto? = null,
)

@JsonClass(generateAdapter = true)
data class WeekRowDto(
    val id: String,
    val title: String = "",
    val reason: String = "",
    val date: String = "",
    val label: String = "",
    val high: Int? = null,
    /** How it starts. */
    val ticked: Boolean = false,
    /** `open`, `added`, `on_list` or `left_out`: only an open one can be ticked. */
    val state: String = "",
    /** "Already on the list". */
    val note: String? = null,
)

/** [line] is null when nothing could be added: then only [problem] is said. */
@JsonClass(generateAdapter = true)
data class WeekAddedDto(
    val id: String? = null,
    val line: String? = null,
    @Json(name = "seen_line") val seenLine: String? = null,
    @Json(name = "can_undo") val canUndo: Boolean = false,
    /** Only in the answer to the tap itself; the page read again doesn't have it. */
    val problem: String? = null,
)

@JsonClass(generateAdapter = true)
data class WeekQuestionDto(
    /** Sent back as it is: on the day itself it is another question, with other words. */
    val id: String,
    /** `plan_request` or `ask_home`. */
    val type: String = "",
    val title: String = "",
    /** Why it is asked. Only this person sees it. */
    val line: String? = null,
    /** The exact words the other person gets. */
    val message: WeekMessageDto? = null,
    /** With `ask_home`, whom to ask, the first chosen; with `plan_request`, who asks. */
    val people: List<WeekPersonDto> = emptyList(),
    val actions: List<WeekActionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class WeekMessageDto(
    /** "Sam gets:". */
    val label: String = "",
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class WeekPersonDto(
    @Json(name = "user_id") val userId: String,
    val name: String = "",
)

/** A button on a question. A [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class WeekActionDto(
    val kind: String = "",
    val label: String = "",
    /** `filled` or `plain`. */
    val style: String? = null,
    val link: String? = null,
    @Json(name = "plan_id") val planId: String? = null,
    @Json(name = "request_ids") val requestIds: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class WeekAddBody(
    @Json(name = "week_id") val weekId: String,
    @Json(name = "row_ids") val rowIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class WeekUndoBody(
    @Json(name = "week_id") val weekId: String,
    @Json(name = "added_id") val addedId: String,
)

@JsonClass(generateAdapter = true)
data class WeekAskBody(
    @Json(name = "week_id") val weekId: String,
    @Json(name = "question_id") val questionId: String,
    @Json(name = "user_id") val userId: String,
)

@JsonClass(generateAdapter = true)
data class WeekMineBody(
    @Json(name = "week_id") val weekId: String,
    @Json(name = "question_id") val questionId: String,
)

@JsonClass(generateAdapter = true)
data class WeekNotNowBody(
    @Json(name = "week_id") val weekId: String,
)
