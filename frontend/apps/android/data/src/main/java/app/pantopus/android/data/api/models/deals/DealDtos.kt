@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareRunDto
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
    /*
     * For "Negotiate for me", which these screens don't have yet. They go back as they came, so an edit here never drops
     * what was chosen elsewhere.
     */
    @Json(name = "target_cents") val targetCents: Int? = null,
    @Json(name = "last_cents") val lastCents: Int? = null,
    val trades: List<DealTradeDto>? = null,
    val questions: List<String>? = null,
    @Json(name = "target_cents_per_hour") val targetCentsPerHour: Int? = null,
    @Json(name = "last_cents_per_hour") val lastCentsPerHour: Int? = null,
    val covers: List<String>? = null,
    @Json(name = "other_minutes") val otherMinutes: Int? = null,
    @Json(name = "start_talks") val startTalks: Boolean? = null,
    @Json(name = "per_day") val perDay: Int? = null,
) {
    override fun toString(): String = "DealTerms"
}

/** Something a poster trades for: work that is worth more to them, or a thing they can provide. */
@JsonClass(generateAdapter = true)
data class DealTradeDto(
    val kind: String,
    val key: String,
    @Json(name = "up_to_cents") val upToCents: Int? = null,
) {
    override fun toString(): String = "DealTrade"
}

/** Days (1 Monday to 7 Sunday) and local times, "09:00" to "17:00". */
@JsonClass(generateAdapter = true)
data class DealWindowDto(
    val days: List<Int> = emptyList(),
    val from: String = "",
    val to: String = "",
)

@JsonClass(generateAdapter = true)
data class DealSubjectDto(
    val type: String,
    val id: String,
)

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
) {
    override fun toString(): String = "DealPreview($role)"
}

@JsonClass(generateAdapter = true)
data class DealPreviewResponse(
    /** Null while there is a problem. */
    @Json(name = "card_id") val cardId: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "rule_id") val ruleId: String? = null,
    val revision: Int? = null,
    val title: String = "",
    val terms: DealTermsDto = DealTermsDto(),
    val summary: List<LabeledValueDto> = emptyList(),
    val allowed: List<String> = emptyList(),
    val never: List<String> = emptyList(),
    @Json(name = "others_see") val othersSee: String? = null,
    @Json(name = "ends_line") val endsLine: String? = null,
    val problems: List<DealProblemDto> = emptyList(),
) {
    override fun toString(): String = "DealPreviewAnswer"
}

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
)

/** `GET /api/ai/deals/{id}`: a deal's own page. */
@JsonClass(generateAdapter = true)
data class DealPageResponse(
    val id: String,
    val role: String = "",
    /** `on`, `paused` or `over`. */
    val state: String = "",
    val revision: Int = 1,
    val title: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val line: String? = null,
    val sentence: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val promise: String? = null,
    val matches: List<DealMatchDto> = emptyList(),
    @Json(name = "matches_line") val matchesLine: String? = null,
    /** "I'll keep looking until Fri, Jan 8. You choose which bids to send." */
    @Json(name = "matches_note") val matchesNote: String? = null,
    val none: DealNoneDto? = null,
    val terms: DealTermsDto = DealTermsDto(),
    val summary: List<LabeledValueDto> = emptyList(),
    val controls: List<AICareControlDto> = emptyList(),
    val history: List<AICareRunDto> = emptyList(),
    /** A poster's: Compare bids. */
    val link: String? = null,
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
)
