@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareRunDto
import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * "Let Pantopus handle it" and "Find work for me" (docs/product/deal-agent/02-pilot-contract.md, sections 8 to 11), behind
 * `deal_agent`. A limit, a minimum rate and travel numbers are private: only ever in a request of their owner and its answer,
 * never in analytics, a report, a log or a link. That is why the classes that hold one write nothing of it as text.
 */

/** What a deal may do and until when; a field that isn't the role's own stays null. */
@JsonClass(generateAdapter = true)
data class DealTermsDto(
    val level: String? = "assist",
    @Json(name = "limit_cents") val limitCents: Int? = null,
    val must: List<String>? = null,
    /** Everything the task asks for is a must, also what is added later. */
    @Json(name = "must_all") val mustAll: Boolean? = null,
    val until: String? = null,
    /** `best_value`, `lowest_cost` or `soonest`. */
    val priority: String? = null,
    val categories: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Int? = null,
    val windows: List<DealWindowDto>? = null,
    @Json(name = "min_net_cents_per_hour") val minNetCentsPerHour: Int? = null,
    @Json(name = "trip_minutes") val tripMinutes: Int? = null,
    @Json(name = "cents_per_mile") val centsPerMile: Int? = null,
    @Json(name = "buffer_minutes") val bufferMinutes: Int? = null,
    /** A poster's: the task it is for. Only in answers. */
    @Json(name = "gig_id") val gigId: String? = null,
    /** The clock its times are on: the task's, or a helper's home's. Only in answers. */
    val zone: String? = null,
    // What Pantopus learned, and what repeats (10-learning-contract.md, sections 6, 8 and 9).
    /** Which fields a remembered preference filled in: they go back as they came, but for the ones the person changed. */
    val learned: List<Map<String, Any?>>? = null,
    /**
     * A poster's: which part of the day goes first when two bids cost the same, as it stands in the JSON (`"morning"`). Left out, a
     * remembered preference may stand in; `null`, written, is "none" and stays none.
     */
    @Json(name = "prefer_time") val preferTime: RawJson? = null,
    /** The clock and the caps of something that repeats. Only in answers: it goes out beside the terms. */
    val repeat: Map<String, Any?>? = null,
    /** "Plan my weekend": its Saturday, the target and the number of jobs. Only in answers. */
    val plan: Map<String, Any?>? = null,
    // "Negotiate for me" (05-negotiation-contract.md, section 7).
    /** A poster's first offer, and the second and last one. */
    @Json(name = "target_cents") val targetCents: Int? = null,
    @Json(name = "last_cents") val lastCents: Int? = null,
    val trades: List<DealTradeDto>? = null,
    /** What it may ask about: `scope`, `supplies`, `time`, `duration`. */
    val questions: List<String>? = null,
    /** A helper's, by the hour after the fee, travel and costs. */
    @Json(name = "target_cents_per_hour") val targetCentsPerHour: Int? = null,
    @Json(name = "last_cents_per_hour") val lastCentsPerHour: Int? = null,
    /** "Handle everything": what it may do once by itself. Read back beside the lower level it is kept with. */
    val auto: DealAutoDto? = null,
    /** What they do and bring: Pantopus never promises anything else. */
    val covers: List<String>? = null,
    @Json(name = "other_minutes") val otherMinutes: Int? = null,
    @Json(name = "start_talks") val startTalks: Boolean? = null,
    @Json(name = "per_day") val perDay: Int? = null,
) {
    override fun toString(): String = "DealTerms"
}

/** A helper's: at most so many yeses to posted prices. A poster's: it reserves one helper. */
@JsonClass(generateAdapter = true)
data class DealAutoDto(
    @Json(name = "most_jobs") val mostJobs: Int? = null,
    val reserve: Boolean? = null,
)

/** Something a poster trades for: work that is worth more to them, or a thing they can provide. */
@JsonClass(generateAdapter = true)
data class DealTradeDto(
    /** [INCLUDE] with [upToCents], or [SUPPLY]. */
    val kind: String,
    val key: String,
    @Json(name = "up_to_cents") val upToCents: Int? = null,
) {
    override fun toString(): String = "DealTrade"

    companion object {
        const val INCLUDE = "include"
        const val SUPPLY = "supply"
    }
}

/** Days (1 Monday to 7 Sunday) and local times, "09:00" to "17:00". */
@JsonClass(generateAdapter = true)
data class DealWindowDto(
    val days: List<Int> = emptyList(),
    val from: String = "",
    val to: String = "",
)

/**
 * What the terms are for: a posted task by its [id], or (`type` "draft") the task as it is being written, so that its poster
 * reads what an instruction would mean. Of a draft only the category is needed, and nothing of it is stored.
 */
@JsonClass(generateAdapter = true)
data class DealSubjectDto(
    val type: String,
    val id: String? = null,
    val category: String? = null,
    val requirements: List<RequirementPickDto>? = null,
    @Json(name = "estimated_duration") val estimatedDuration: Double? = null,
    @Json(name = "schedule_type") val scheduleType: String? = null,
    @Json(name = "scheduled_start") val scheduledStart: String? = null,
    @Json(name = "time_window_start") val timeWindowStart: String? = null,
    @Json(name = "time_window_end") val timeWindowEnd: String? = null,
    val deadline: String? = null,
    @Json(name = "engagement_mode") val engagementMode: String? = null,
    @Json(name = "pay_type") val payType: String? = null,
    /** In dollars, where the poster set one. */
    val price: Double? = null,
    /** Only for the clock there and a typical price. */
    val location: DealPlaceDto? = null,
) {
    override fun toString(): String = "DealSubject($type)"

    companion object {
        const val GIG = "gig"
        const val DRAFT = "draft"
    }
}

@JsonClass(generateAdapter = true)
data class DealPlaceDto(
    val latitude: Double,
    val longitude: Double,
) {
    override fun toString(): String = "DealPlace"
}

/** `POST /api/ai/deals/preview`: how the server understands the terms. It gives no permission. */
@JsonClass(generateAdapter = true)
data class DealPreviewBody(
    /** `poster` or `helper`. */
    val role: String,
    val subject: DealSubjectDto? = null,
    val terms: DealTermsDto,
    @Json(name = "device_time_zone") val deviceTimeZone: String? = null,
    @Json(name = "rule_id") val ruleId: String? = null,
    val revision: Int? = null,
    /** "Repeat this", as it stands: no quiet hours are `null`, and said. */
    val repeat: RawJson? = null,
    /** The names of the terms that a card of the assistant's filled in from what they said. */
    val said: List<String>? = null,
) {
    override fun toString(): String = "DealPreview($role)"
}

@JsonClass(generateAdapter = true)
data class DealPreviewResponse(
    @Json(name = "card_id") override val cardId: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "rule_id") val ruleId: String? = null,
    val revision: Int? = null,
    val title: String = "",
    val terms: DealTermsDto = DealTermsDto(),
    override val summary: List<LabeledValueDto> = emptyList(),
    override val allowed: List<String> = emptyList(),
    override val never: List<String> = emptyList(),
    @Json(name = "others_see") override val othersSee: String? = null,
    @Json(name = "ends_line") val endsLine: String? = null,
    override val problems: List<DealProblemDto> = emptyList(),
    /** The ways to be helped. One that isn't offered is shown only with its reason. */
    val levels: List<DealLevelDto> = emptyList(),
    /** A poster's: a labeled price to aim from. */
    val typical: DealTypicalDto? = null,
    /** A helper's: what they can say they do and bring, by category. */
    @Json(name = "covers_options") val coversOptions: List<DealCoversDto> = emptyList(),
    /** By the name of a term; null for one the sheet has to ask. */
    val suggested: Map<String, SuggestedDto?> = emptyMap(),
    /** What is in the closed row "Adjust negotiation preferences"; null: nothing to adjust on this level. */
    @Json(name = "adjust_line") val adjustLine: String? = null,
    /** "What you get": a summary, never the permission. */
    val get: List<String> = emptyList(),
    /** What a remembered preference filled in or decides, by its field. */
    val uses: List<UsedPreferenceDto> = emptyList(),
    val suggestion: SuggestionDto? = null,
) : ReadPermission {
    override fun toString(): String = "DealPreviewAnswer"
}

/** How much Pantopus does: "Assist me", "Negotiate for me" or "Handle everything". */
@JsonClass(generateAdapter = true)
data class DealLevelDto(
    val id: String,
    val title: String = "",
    val line: String? = null,
    val offered: Boolean = true,
    val why: String? = null,
    /** A second line under the chosen one: "I also negotiate, starting at $45 an hour." */
    val also: String? = null,
    /** What is allowed on a page of its own after the sheet, for a level that the sheet alone doesn't give. */
    val then: DealLevelThenDto? = null,
    /** With `needs`: what they can do so that it is offered to them. */
    val blocked: DealBlockedDto? = null,
) {
    override fun toString(): String = "DealLevel($id)"

    companion object {
        const val ASSIST = "assist"
        const val NEGOTIATE = "negotiate"
        const val HANDLE = "handle"
    }
}

/** [kind] is the page that comes next; [line] says so before. */
@JsonClass(generateAdapter = true)
data class DealLevelThenDto(
    val kind: String = "",
    val line: String = "",
) {
    companion object {
        /** The two yeses of a buyer: one match, and one hold on one card. */
        const val HOLD_PERMISSION = "hold_permission"
    }
}

@JsonClass(generateAdapter = true)
data class DealTypicalDto(
    @Json(name = "low_cents") val lowCents: Int = 0,
    @Json(name = "high_cents") val highCents: Int = 0,
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class DealCoversDto(
    val category: String = "",
    val items: List<DealCoverDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class DealCoverDto(
    val key: String,
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class DealProblemDto(
    val field: String? = null,
    val line: String = "",
    /** `ADULT_CONFIRM_NEEDED`: the app asks its usual question once, then previews again. */
    val code: String? = null,
) {
    override fun toString(): String = "DealProblem"
}

/** `POST /api/ai/rules` with a preview's card: exactly what was read is turned on. */
@JsonClass(generateAdapter = true)
data class DealSaveBody(
    @Json(name = "card_id") val cardId: String,
)

@JsonClass(generateAdapter = true)
data class DealSaveResponse(
    val rule: DealRuleDto,
)

@JsonClass(generateAdapter = true)
data class DealRuleDto(
    val id: String,
    val role: String? = null,
    val revision: Int? = null,
    val state: String? = null,
    /** How it stands with their home now; null without a home's searches. */
    @Json(name = "home_shared") val homeShared: Boolean? = null,
)

/** `GET /api/ai/deals/{id}`: a deal's own page. */
@JsonClass(generateAdapter = true)
data class DealPageResponse(
    val id: String,
    val role: String = "",
    /** `on`, `paused` or `over`. */
    val state: String = "",
    val revision: Int = 1,
    /** `assist` or `negotiate`. */
    val level: String? = null,
    /** The discussions it speaks in, newest first. */
    val talks: List<TalkItemDto> = emptyList(),
    /** For a poster with "Assist me": what Pantopus would have sent, and didn't. */
    @Json(name = "would_offer") val wouldOffer: List<WouldOfferDto> = emptyList(),
    val title: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val progress: DealProgressDto? = null,
    val line: String? = null,
    val sentence: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val promise: String? = null,
    val matches: List<DealMatchDto> = emptyList(),
    @Json(name = "matches_line") val matchesLine: String? = null,
    /** A helper's: the posted prices Pantopus said yes to, newest first. */
    val yeses: List<DealYesDto> = emptyList(),
    /** "I'll keep looking until Fri, Jan 8. You choose which bids to send." */
    @Json(name = "matches_note") val matchesNote: String? = null,
    val none: DealNoneDto? = null,
    val terms: DealTermsDto = DealTermsDto(),
    val summary: List<LabeledValueDto> = emptyList(),
    val controls: List<AICareControlDto> = emptyList(),
    val history: List<AICareRunDto> = emptyList(),
    /** A poster's: Compare bids. */
    val link: String? = null,
    /** It repeats: its page is [RepeatPageResponse] (`deal_learning`). */
    val repeats: Boolean = false,
    /** Something repeating started this one. */
    val repeat: StartedByRepeatDto? = null,
    /** A helper's with "Handle everything": why it doesn't say yes for them at the moment. */
    val blocked: DealBlockedDto? = null,
    /** A weekend plan's, null while it is paused or over. */
    val schedule: WeekendScheduleDto? = null,
    /** A poster's (`deal_auto_hire`): what Pantopus may book by itself, or that it can be allowed. */
    val permission: HoldPermissionDto? = null,
    @Json(name = "before_booking") val beforeBooking: BeforeBookingDto? = null,
) {
    val isHelper: Boolean get() = role == ROLE_HELPER

    /** Buying and selling come later: this build shows such a deal, and never reads its terms as another kind's. */
    val isKnown: Boolean get() = role == ROLE_HELPER || role == ROLE_POSTER

    override fun toString(): String = "DealPage($role, $state)"

    companion object {
        const val ROLE_HELPER = "helper"
        const val ROLE_POSTER = "poster"
        const val ON = "on"
        const val PAUSED = "paused"
        const val OVER = "over"
    }
}

/** A yes that Pantopus gave for a helper: the poster still picks (09-commitment-contract.md, section 3). */
@JsonClass(generateAdapter = true)
data class DealYesDto(
    @Json(name = "bid_id") val bidId: String,
    val title: String = "",
    /** "$60 · Saturday, January 2, 9–10 AM" */
    val line: String = "",
    val badge: DealBadgeDto? = null,
    /** "They pick by Sat at 11 AM. Nothing is booked yet." */
    @Json(name = "state_line") val stateLine: String = "",
    /** `booked` once the poster has picked it, whatever became of it since; before that where the bid stands. */
    val state: String? = null,
    val link: String? = null,
) {
    override fun toString(): String = "DealYes"
}

/** "I'd offer Alex $80, what you aim for.": for its owner to look at and send themself. */
@JsonClass(generateAdapter = true)
data class WouldOfferDto(
    @Json(name = "bid_id") val bidId: String,
    val name: String = "",
    val line: String = "",
    /** A question's: what it would ask about. */
    val about: List<String> = emptyList(),
    /** An offer's: what the sheet starts with. */
    val form: TalkFormDto? = null,
) {
    override fun toString(): String = "WouldOffer"
}

/** One open task that fits a helper's search. */
@JsonClass(generateAdapter = true)
data class DealMatchDto(
    @Json(name = "gig_id") val gigId: String,
    val title: String = "",
    @Json(name = "when_line") val whenLine: String? = null,
    @Json(name = "price_line") val priceLine: String? = null,
    @Json(name = "pay_line") val payLine: String? = null,
    @Json(name = "place_line") val placeLine: String? = null,
    /** `yes`, or `ask`: something isn't said, so it counts for nothing until it is. */
    val fit: String = "yes",
    val why: String? = null,
    val link: String? = null,
) {
    override fun toString(): String = "DealMatch($gigId)"
}

@JsonClass(generateAdapter = true)
data class DealNoneDto(
    val title: String = "",
    val line: String? = null,
    val code: String? = null,
    val actions: List<String> = emptyList(),
)

/** `GET /api/ai/taken-care-of/pause-preview`: what stops and what doesn't, before "Pause all". */
@JsonClass(generateAdapter = true)
data class PausePreviewResponse(
    val title: String = "",
    val cards: List<PauseCardDto> = emptyList(),
    val note: String? = null,
    val yes: String = "",
    val no: String = "",
)

@JsonClass(generateAdapter = true)
data class PauseCardDto(
    /** `plain`, or `warn` for something that needs attention. */
    val tone: String = "plain",
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
    /** What the way to it is called: "See the sale", "Pay or release". */
    val button: String? = null,
)
