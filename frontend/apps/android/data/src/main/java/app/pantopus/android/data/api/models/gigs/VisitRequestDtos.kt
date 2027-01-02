package app.pantopus.android.data.api.models.gigs

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Asking a helper a person already had for one new visit, in private (`backend/services/gig/bookAgain.js`). Only these two read
 * it. No answer holds a street, how to get in, or the notes of the earlier visit.
 */

/** A start, a length and a price: what was asked, suggested or agreed. */
@JsonClass(generateAdapter = true)
data class VisitTermsDto(
    val start: String,
    val minutes: Int? = null,
    val price: Double = 0.0,
)

@JsonClass(generateAdapter = true)
data class VisitPersonDto(
    val id: String,
    val name: String,
    @Json(name = "photo_url") val photoUrl: String? = null,
    /** What a poster reads of the helper. Without a rating nobody reviewed them yet. */
    val rating: Double? = null,
    val reviews: Int? = null,
    /** What the helper reads of the poster. */
    @Json(name = "verified_home") val verifiedHome: Boolean? = null,
    val miles: Int? = null,
)

/** The finished task it began from. */
@JsonClass(generateAdapter = true)
data class VisitEarlierTaskDto(
    val id: String,
    val title: String,
    val price: Double? = null,
    @Json(name = "done_at") val doneAt: String? = null,
)

/** One thing the job includes, or that one of the two brings. */
@JsonClass(generateAdapter = true)
data class VisitIncludedDto(
    val key: String,
    val label: String,
)

/** `GET /api/gigs/:gigId/book-again`. */
@JsonClass(generateAdapter = true)
data class BookAgainPageDto(
    @Json(name = "can_ask") val canAsk: Boolean,
    /** One from this task waits already: it is opened instead of the form. */
    @Json(name = "request_id") val requestId: String? = null,
    val helper: VisitPersonDto? = null,
    val source: VisitEarlierTaskDto,
    @Json(name = "start_from") val startFrom: VisitStartDto,
    /** What was told about the earlier visit alone, and isn't taken along. */
    @Json(name = "left_out") val leftOut: List<VisitIncludedDto> = emptyList(),
    @Json(name = "time_zone") val timeZone: String? = null,
    val paid: VisitPaidDto = VisitPaidDto(),
    val rules: VisitRulesDto = VisitRulesDto(),
)

@JsonClass(generateAdapter = true)
data class VisitStartDto(
    val title: String,
    val description: String? = null,
    val category: String? = null,
    val includes: List<VisitIncludedDto>? = null,
    val minutes: Int? = null,
)

@JsonClass(generateAdapter = true)
data class VisitPaidDto(
    val allowed: Boolean = false,
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class VisitRulesDto(
    @Json(name = "answer_hours") val answerHours: Int = 24,
    @Json(name = "furthest_days") val furthestDays: Int = 180,
    @Json(name = "shortest_minutes") val shortestMinutes: Int = 15,
    @Json(name = "longest_minutes") val longestMinutes: Int = 1440,
)

/** One request, as the one of the two who reads it may see it. What they can do is in [can] alone. */
@JsonClass(generateAdapter = true)
data class VisitRequestDto(
    val id: String,
    val version: Int,
    val role: String,
    val state: String,
    @Json(name = "ended_by") val endedBy: String? = null,
    val can: List<String> = emptyList(),
    val title: String,
    val description: String? = null,
    val category: String? = null,
    val includes: List<VisitIncludedDto>? = null,
    /** What was asked first. It stays so after a change was agreed. */
    val asked: VisitTermsDto,
    @Json(name = "time_zone") val timeZone: String? = null,
    @Json(name = "answer_by") val answerBy: String? = null,
    @Json(name = "ended_at") val endedAt: String? = null,
    val change: VisitChangeDto? = null,
    val note: String? = null,
    val answer: VisitAnswerDto? = null,
    val agreed: VisitTermsDto? = null,
    @Json(name = "task_id") val taskId: String? = null,
    /** Null: that account is gone. */
    val other: VisitPersonDto? = null,
    val source: VisitEarlierTaskDto? = null,
    /** `free`, `busy` or `unclear`, for the helper alone. */
    @Json(name = "your_time") val yourTime: String? = null,
    @Json(name = "can_ask_again") val canAskAgain: Boolean = false,
    val unpaid: VisitUnpaidDto? = null,
    @Json(name = "not_held") val notHeld: VisitNotHeldDto? = null,
) {
    val isHelpers: Boolean get() = role == "helper"

    /** The helper let the time to answer pass. */
    val missedByHelper: Boolean get() = state == "no_answer" && endedBy == "helper"
}

/** Both said yes, and nothing is held. The helper reads nothing in it. */
@JsonClass(generateAdapter = true)
data class VisitUnpaidDto(
    /** Why, shown as it is. */
    val line: String? = null,
)

/** A booked visit whose money isn't held yet, or any more. */
@JsonClass(generateAdapter = true)
data class VisitNotHeldDto(
    /** Shown as it is, to both. */
    val line: String? = null,
)

/** The helper's one suggestion. */
@JsonClass(generateAdapter = true)
data class VisitChangeDto(
    val start: String,
    val minutes: Int? = null,
    val price: Double = 0.0,
    val note: String? = null,
) {
    val terms: VisitTermsDto get() = VisitTermsDto(start, minutes, price)
}

@JsonClass(generateAdapter = true)
data class VisitAnswerDto(
    /** `busy` or `break`. "I'd rather not say" reaches nobody. */
    val reason: String? = null,
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class VisitRequestReplyDto(
    val request: VisitRequestDto,
)

/** `GET /api/gigs/requests`: those that wait, and those that ended in the last 30 days. */
@JsonClass(generateAdapter = true)
data class VisitRequestListDto(
    val sent: List<VisitRequestDto> = emptyList(),
    val received: List<VisitRequestDto> = emptyList(),
)

/** What is asked. [requestId] is made once for a form and kept when the same form is sent again after a lost answer. */
@JsonClass(generateAdapter = true)
data class VisitAskBody(
    @Json(name = "request_id") val requestId: String,
    val start: String,
    val minutes: Int,
    val price: Double,
    val title: String,
    val description: String?,
    val note: String?,
)

@JsonClass(generateAdapter = true)
data class VisitAnswerBody(
    /** As it was read. */
    val version: Int,
    /** `yes`, `no`, `suggest` or `take_back`. */
    val answer: String,
    val reason: String? = null,
    val note: String? = null,
    val start: String? = null,
    val minutes: Int? = null,
    val price: Double? = null,
)
