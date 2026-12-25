package app.pantopus.android.data.api.models.tables

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Asking a café on Pantopus for a table (`table_requests`; docs/product/autopilot-v2/15-friends-and-plans-contract.md,
 * section 6). The café sees a first name, the group's size, the day and the time, and nothing else. No money moves.
 */

/** A button; a [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class TableActionDto(
    val kind: String = "",
    val label: String = "",
    val style: String? = null,
    @Json(name = "request_id") val requestId: String? = null,
    val link: String? = null,
    /** With `plan_change` and `plan_tell_open`. */
    @Json(name = "plan_id") val planId: String? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    val place: Boolean = false,
    val about: String? = null,
    /** With `table_elsewhere`: what to ask another café for. */
    val at: String? = null,
    val people: Int? = null,
    /** With "Keep it" and "Take it for 10:00 AM", for a table whose plan moved: which change of the plan is meant. */
    val change: String? = null,
)

/** The table stays, or is taken, although its plan changed; [change] exactly as the button has it. */
@JsonClass(generateAdapter = true)
data class TableChangeRequest(
    val change: String,
)

/** One request, as the person who asked reads it. */
@JsonClass(generateAdapter = true)
data class TableRequestDto(
    val id: String,
    /** `asked`, `held`, `other_time`, `taken`, `said_no`, `no_answer`, `let_go`, `withdrawn`, `fell_through` or `over`. */
    val state: String = "",
    val business: TableNameDto? = null,
    val location: TableNameDto? = null,
    val title: String = "",
    val line: String? = null,
    val facts: List<String> = emptyList(),
    /** When what is waited for, or held, ends. */
    @Json(name = "ends_at") val endsAt: String? = null,
    /** The plan goes on there at another time than this table's: said before everything else. */
    val moved: TableMovedDto? = null,
    val actions: List<TableActionDto> = emptyList(),
) {
    /** Somebody still has to answer, by [endsAt]. */
    val waits: Boolean get() = state in WAITS

    companion object {
        private val WAITS = setOf("asked", "held", "other_time")
    }
}

@JsonClass(generateAdapter = true)
data class TableMovedDto(
    /** "Your plan on Saturday is at noon now. This table is for 10:00 AM." */
    val line: String = "",
    /** What becomes of the old table when they ask again, or why the café can't be asked. */
    val note: String? = null,
)

/** With `409 REQUEST_MOVED_ON`: somebody was faster, and what was wanted is asked once more. */
@JsonClass(generateAdapter = true)
data class TableConfirmDto(
    val title: String = "",
    val line: String? = null,
    val yes: String = "",
    val no: String = "",
)

/** `POST /api/table-requests/{id}/ask-again`. */
@JsonClass(generateAdapter = true)
data class AskTableAgainRequest(
    val at: String,
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** The one quiet row on the host's own plan page about a table at the café it meets at (contract 15, section 6.7). */
@JsonClass(generateAdapter = true)
data class PlanTableRowDto(
    /** `can_ask`, `asked`, `held`, `other_time`, `taken` or `fell_through`. */
    val state: String = "",
    val title: String = "",
    val line: String? = null,
    /** The table's own page; null with `can_ask`. */
    val link: String? = null,
    val ask: PlanTableAskDto? = null,
)

/** What the sheet opens with. */
@JsonClass(generateAdapter = true)
data class PlanTableAskDto(
    @Json(name = "business_id") val businessId: String,
    @Json(name = "business_name") val businessName: String = "",
    @Json(name = "location_id") val locationId: String,
    @Json(name = "time_zone") val timeZone: String = "",
    @Json(name = "plan_id") val planId: String? = null,
    val at: String,
    val people: Int = 2,
)

@JsonClass(generateAdapter = true)
data class TableNameDto(
    val id: String? = null,
    val name: String = "",
)

@JsonClass(generateAdapter = true)
data class TableRequestResponse(
    val request: TableRequestDto? = null,
)

/** A place of the café this person may ask, with its own clock. */
@JsonClass(generateAdapter = true)
data class TablePlaceDto(
    val id: String,
    val name: String = "",
    @Json(name = "time_zone") val timeZone: String = "",
)

@JsonClass(generateAdapter = true)
data class TablePlacesResponse(
    val places: List<TablePlaceDto> = emptyList(),
)

/** What the sheet says before anything is sent. */
@JsonClass(generateAdapter = true)
data class TablePreviewDto(
    val title: String = "",
    val line: String = "",
    /** Exactly what the café gets to see. */
    @Json(name = "sees_line") val seesLine: String = "",
    @Json(name = "answer_line") val answerLine: String = "",
    @Json(name = "then_line") val thenLine: String? = null,
    @Json(name = "nothing_line") val nothingLine: String? = null,
)

/** What is asked for. */
data class TableAsk(
    val businessId: String,
    val locationId: String?,
    val at: String,
    val people: Int,
    val planId: String?,
)

@JsonClass(generateAdapter = true)
data class AskTableRequest(
    @Json(name = "business_id") val businessId: String,
    @Json(name = "location_id") val locationId: String? = null,
    val at: String,
    val people: Int,
    @Json(name = "plan_id") val planId: String? = null,
    /** The same id twice asks once. */
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** "Let the table go too?", after the host moved or canceled a plan a café has a table for. */
@JsonClass(generateAdapter = true)
data class TableQuestionDto(
    val title: String = "",
    val line: String? = null,
    val actions: List<TableActionDto> = emptyList(),
    /** Another café has one too: asked about after this one. */
    val next: TableQuestionDto? = null,
)

// ---- the café's side ----

/** The same request, as the café reads it. */
@JsonClass(generateAdapter = true)
data class CafeTableDto(
    val id: String,
    val state: String = "",
    val title: String = "",
    val line: String = "",
    /** "Maya, group of 7". */
    val from: String = "",
    /** Which of the café's places it is for. */
    val place: String? = null,
    /** Where it stands: "Held for Maya until Friday at noon". */
    val note: String? = null,
    @Json(name = "answer_line") val answerLine: String? = null,
    @Json(name = "nothing_line") val nothingLine: String? = null,
    val at: String = "",
    @Json(name = "time_zone") val timeZone: String = "",
    /** The proposed end of the hold, which the café can change. */
    @Json(name = "hold_until") val holdUntil: String? = null,
    @Json(name = "hold_until_line") val holdUntilLine: String? = null,
    val actions: List<TableActionDto> = emptyList(),
    /** For someone who may not turn these requests off. */
    @Json(name = "stop_line") val stopLine: String? = null,
) {
    fun action(kind: String): TableActionDto? = actions.firstOrNull { it.kind == kind }

    /** "Maya". */
    val firstName: String get() = from.substringBefore(',').substringBefore(' ').ifBlank { "them" }
}

@JsonClass(generateAdapter = true)
data class CafeTablesResponse(
    val requests: List<CafeTableDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CafeTableResponse(
    /** Null: it is gone from the café's list. */
    val request: CafeTableDto? = null,
    /** With a no: "Maya was told that you can't", for the card until the page is left. */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class CafeAnswerRequest(
    /** `hold`, `other_time`, `no`, `take_back` or `stop`. */
    val answer: String,
    val at: String? = null,
    val until: String? = null,
)
