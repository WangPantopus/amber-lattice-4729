@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * What Pantopus may learn from, a suggestion, "Would you choose this again?" and one remembered preference
 * (docs/product/deal-agent/10-learning-contract.md), behind `deal_learning`. All of it is the person's own: never in analytics,
 * a report, a log or a link. That is why these classes write nothing of it as text. A preference breaks a tie or fills in a
 * form; it never allows anything.
 */

/** `GET /api/ai/learning`: "What I can learn from". */
@JsonClass(generateAdapter = true)
data class LearningPageResponse(
    val title: String = "",
    val promise: String = "",
    val never: String = "",
    val sources: List<LearningSourceDto> = emptyList(),
    val suggestion: SuggestionDto? = null,
    val preferences: List<RememberedPreferenceDto> = emptyList(),
    val declined: List<DeclinedPreferenceDto> = emptyList(),
    /** After a source was turned off: what came from it, and the searches that rested on it. */
    val held: List<HeldPreferenceDto>? = null,
    val touched: List<TouchedDealDto>? = null,
) {
    override fun toString(): String = "LearningPage"
}

@JsonClass(generateAdapter = true)
data class LearningSourceDto(
    /** `past_deals`, `searches` or `saves`. */
    val id: String,
    val title: String = "",
    val line: String = "",
    val range: String = "",
    val on: Boolean = false,
    @Json(name = "since_line") val sinceLine: String? = null,
) {
    override fun toString(): String = "LearningSource($id)"
}

/** All of it is shown before its buttons, and [seen] goes back as it came. */
@JsonClass(generateAdapter = true)
data class SuggestionDto(
    val id: String,
    val title: String = "",
    val preference: String = "",
    val does: String = "",
    @Json(name = "source_line") val sourceLine: String = "",
    val note: String = "",
    val actions: List<SuggestionActionDto> = emptyList(),
    val seen: String = "",
) {
    override fun toString(): String = "Suggestion"
}

@JsonClass(generateAdapter = true)
data class SuggestionActionDto(
    /** [REMEMBER], [ONCE] or [NO]. */
    val answer: String,
    val label: String = "",
) {
    companion object {
        const val REMEMBER = "remember"
        const val ONCE = "once"
        const val NO = "no"
    }
}

@JsonClass(generateAdapter = true)
data class RememberedPreferenceDto(
    @Json(name = "memory_id") val memoryId: String,
    /** Which preference it is, "item_way:large:delivery": the same as its suggestion's. */
    val id: String = "",
    val title: String = "",
    /** `in_use`, or `held` while what it came from is turned off. */
    val state: String = "",
    @Json(name = "state_line") val stateLine: String? = null,
) {
    override fun toString(): String = "RememberedPreference"
}

@JsonClass(generateAdapter = true)
data class DeclinedPreferenceDto(
    val id: String,
    val title: String = "",
    /** "Ask me again" */
    val label: String = "",
) {
    override fun toString(): String = "DeclinedPreference"
}

@JsonClass(generateAdapter = true)
data class HeldPreferenceDto(
    /** Its memory's id. */
    val id: String,
    val title: String = "",
) {
    override fun toString(): String = "HeldPreference"
}

/** What a change did to a search that rested on it: "Goes on without it.", "Paused. Review it to start again.". */
@JsonClass(generateAdapter = true)
data class TouchedDealDto(
    @Json(name = "deal_id") val dealId: String,
    val title: String = "",
    val state: String? = null,
    val line: String = "",
    val link: String? = null,
) {
    /** This change paused it, so it waits to be read again. One that was paused before only lost what was forgotten. */
    val waits: Boolean get() = line.startsWith("Paused.")

    override fun toString(): String = "TouchedDeal"
}

@JsonClass(generateAdapter = true)
data class LearningSourceBody(val on: Boolean)

@JsonClass(generateAdapter = true)
data class LearningAskAgainBody(val id: String) {
    override fun toString(): String = "LearningAskAgain"
}

@JsonClass(generateAdapter = true)
data class SuggestionAnswerBody(
    val id: String,
    val seen: String,
    val answer: String,
) {
    override fun toString(): String = "SuggestionAnswer"
}

@JsonClass(generateAdapter = true)
data class SuggestionAnswerResponse(
    @Json(name = "memory_id") val memoryId: String? = null,
)

/** Three things Taken care of may add, each of them or null. */
@JsonClass(generateAdapter = true)
data class LearningBlockDto(
    val again: AgainDto? = null,
    val suggestion: SuggestionDto? = null,
    val week: WeekBehindDto? = null,
) {
    override fun toString(): String = "LearningBlock"
}

/** "Would you choose this again?", about one finished thing. No answer means nothing. */
@JsonClass(generateAdapter = true)
data class AgainDto(
    val type: String,
    val id: String,
    val title: String = "",
    val about: String = "",
    val line: String = "",
    val answers: List<AgainAnswerDto> = emptyList(),
    @Json(name = "reasons_title") val reasonsTitle: AgainTitlesDto = AgainTitlesDto(),
    val reasons: AgainReasonsDto = AgainReasonsDto(),
    /** Never a reason: something that went wrong has a way of its own. */
    val problem: AgainProblemDto? = null,
    val answer: AgainSaidDto? = null,
    /** After a yes: opens the sheet with these terms, and starts nothing. */
    val repeat: AgainRepeatDto? = null,
) {
    override fun toString(): String = "Again($type)"

    companion object {
        const val YES = "yes"
        const val NO = "no"
    }
}

@JsonClass(generateAdapter = true)
data class AgainAnswerDto(val answer: String, val label: String = "")

@JsonClass(generateAdapter = true)
data class AgainTitlesDto(val yes: String = "", val no: String = "")

@JsonClass(generateAdapter = true)
data class AgainReasonsDto(
    val yes: List<AgainReasonDto> = emptyList(),
    val no: List<AgainReasonDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class AgainReasonDto(val id: String, val label: String = "")

@JsonClass(generateAdapter = true)
data class AgainProblemDto(val label: String = "", val link: String? = null)

@JsonClass(generateAdapter = true)
data class AgainSaidDto(
    val answer: String,
    val reasons: List<String> = emptyList(),
) {
    override fun toString(): String = "AgainSaid"
}

@JsonClass(generateAdapter = true)
data class AgainRepeatDto(
    val label: String = "",
    /** `buyer`, `helper` or `poster`. */
    val role: String = "",
    /** As the server gave them: they go into the sheet, and back, whole. */
    val terms: Map<String, Any?> = emptyMap(),
    val repeat: Map<String, Any?> = emptyMap(),
) {
    override fun toString(): String = "AgainRepeat($role)"
}

@JsonClass(generateAdapter = true)
data class AgainBody(
    val type: String,
    val id: String,
    val answer: String,
    val reasons: List<String>,
) {
    override fun toString(): String = "AgainBody($type)"
}

/** "Your last seven days", once something has repeated for a week. */
@JsonClass(generateAdapter = true)
data class WeekBehindDto(
    val title: String = "",
    val range: String = "",
    val rows: List<WeekRowDto> = emptyList(),
    /** What waits for a decision stands first. */
    val decide: List<WeekDecideDto> = emptyList(),
) {
    override fun toString(): String = "WeekBehind"
}

@JsonClass(generateAdapter = true)
data class WeekRowDto(
    @Json(name = "deal_id") val dealId: String,
    val title: String = "",
    val line: String = "",
    val missed: List<WeekMissedDto> = emptyList(),
    val link: String? = null,
) {
    override fun toString(): String = "WeekRow"
}

@JsonClass(generateAdapter = true)
data class WeekMissedDto(val title: String = "", val line: String = "") {
    override fun toString(): String = "WeekMissed"
}

@JsonClass(generateAdapter = true)
data class WeekDecideDto(val title: String = "", val line: String = "", val link: String? = null) {
    override fun toString(): String = "WeekDecide"
}

/** `GET /api/ai/learning/preferences/{id}`: one remembered preference (08B). */
@JsonClass(generateAdapter = true)
data class PreferenceResponse(
    val id: String = "",
    val title: String = "",
    /** `in_use` or [HELD]. */
    val state: String = "",
    val why: PreferenceWhyDto = PreferenceWhyDto(),
    @Json(name = "remembered_line") val rememberedLine: String = "",
    @Json(name = "used_in") val usedIn: PreferenceUsedDto = PreferenceUsedDto(),
    val forget: PreferenceForgetDto = PreferenceForgetDto(),
    /** Null: a kind of work or a ticked row is forgotten, not changed. */
    val edit: PreferenceEditDto? = null,
    /** `forget`, `edit`, and `keep` for one that is put aside. */
    val actions: List<PreferenceActionDto> = emptyList(),
    val touched: List<TouchedDealDto>? = null,
) {
    override fun toString(): String = "Preference($state)"

    companion object {
        const val HELD = "held"
    }
}

@JsonClass(generateAdapter = true)
data class PreferenceWhyDto(val title: String = "", val line: String = "") {
    override fun toString(): String = "PreferenceWhy"
}

@JsonClass(generateAdapter = true)
data class PreferenceUsedDto(
    /** "Used in one search", also with no rows: "Not used in a search now". */
    val title: String = "",
    val rows: List<PreferenceUseDto> = emptyList(),
) {
    override fun toString(): String = "PreferenceUsed"
}

@JsonClass(generateAdapter = true)
data class PreferenceUseDto(
    @Json(name = "deal_id") val dealId: String,
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
) {
    override fun toString(): String = "PreferenceUse"
}

@JsonClass(generateAdapter = true)
data class PreferenceForgetDto(val title: String = "", val line: String = "", val note: String = "") {
    override fun toString(): String = "PreferenceForget"
}

@JsonClass(generateAdapter = true)
data class PreferenceEditDto(
    val title: String = "",
    val choices: List<PreferenceChoiceDto> = emptyList(),
) {
    override fun toString(): String = "PreferenceEdit"
}

@JsonClass(generateAdapter = true)
data class PreferenceChoiceDto(
    val value: String,
    val label: String = "",
    val chosen: Boolean = false,
) {
    override fun toString(): String = "PreferenceChoice"
}

@JsonClass(generateAdapter = true)
data class PreferenceActionDto(val kind: String, val label: String = "")

@JsonClass(generateAdapter = true)
data class PreferenceEditBody(val value: String) {
    override fun toString(): String = "PreferenceEditBody"
}

/** `DELETE /api/ai/memory…?touched=true`: what forgetting did to searches that rested on it. */
@JsonClass(generateAdapter = true)
data class ForgottenResponse(
    /** How many, after "Forget everything". */
    val deleted: Int? = null,
    val touched: List<TouchedDealDto> = emptyList(),
) {
    override fun toString(): String = "Forgotten"
}

/** What a sheet says beside a field that came from a preference. */
@JsonClass(generateAdapter = true)
data class UsedPreferenceDto(
    @Json(name = "memory_id") val memoryId: String,
    val field: String = "",
    val title: String = "",
    val line: String = "",
) {
    override fun toString(): String = "UsedPreference"
}
