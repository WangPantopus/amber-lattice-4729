@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareRunDto
import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import org.json.JSONArray
import org.json.JSONObject

/*
 * "Repeat this" and "Plan my weekend" (docs/product/deal-agent/10-learning-contract.md, sections 8 and 9), behind `deal_learning`.
 * The terms are kept as the server gave them ([DealFields]) and go back whole: only then does something that repeats keep its own
 * first day and its counts, and `null` stay "none" where a missing field would let a preference stand in.
 */

/** A deal's terms, a clock or a plan as they came, by the server's names. Private: never written as text. */
class DealFields(private val fields: Map<String, Any?> = emptyMap()) {
    fun toMap(): Map<String, Any?> = fields

    operator fun get(name: String): Any? = fields[name]

    fun text(name: String): String? = fields[name] as? String

    /** Every number of a JSON answer is a decimal one here. */
    fun number(name: String): Double? = (fields[name] as? Number)?.toDouble()

    fun int(name: String): Int? = number(name)?.toInt()

    fun texts(name: String): List<String> = (fields[name] as? List<*>).orEmpty().filterIsInstance<String>()

    @Suppress("UNCHECKED_CAST")
    fun fields(name: String): DealFields? = (fields[name] as? Map<String, Any?>)?.let(::DealFields)

    /** Said to be nothing, which isn't the same as not said. */
    fun isNull(name: String): Boolean = name in fields && fields[name] == null

    fun with(vararg changed: Pair<String, Any?>): DealFields = DealFields(fields + changed)

    fun without(vararg names: String): DealFields = DealFields(fields - names.toSet())

    /** As it stands, `null` included. */
    fun toRaw(): RawJson = RawJson(JSONObject(fields).toString())

    override fun equals(other: Any?): Boolean = other is DealFields && other.fields == fields

    override fun hashCode(): Int = fields.hashCode()

    override fun toString(): String = "DealFields"

    companion object {
        /** What [toRaw] wrote. */
        fun from(json: String): DealFields = DealFields(JSONObject(json).asMap())

        private fun JSONObject.asMap(): Map<String, Any?> {
            val names = keys().asSequence().map { it.toString() }
            return names.associateWith { valueOf(get(it)) }
        }

        private fun valueOf(one: Any?): Any? =
            when (one) {
                JSONObject.NULL -> null
                is JSONObject -> one.asMap()
                is JSONArray -> (0 until one.length()).map { valueOf(one.get(it)) }
                else -> one
            }
    }
}

/** `POST /api/ai/deals/preview` for a form that keeps the terms as they came. It gives no permission. */
@JsonClass(generateAdapter = true)
data class FieldsPreviewResponse(
    @Json(name = "card_id") override val cardId: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "rule_id") val ruleId: String? = null,
    val title: String = "",
    @Json(name = "terms") val rawTerms: Map<String, Any?> = emptyMap(),
    override val summary: List<LabeledValueDto> = emptyList(),
    /** "What you get": it changes with the level. */
    val get: List<String> = emptyList(),
    override val allowed: List<String> = emptyList(),
    override val never: List<String> = emptyList(),
    @Json(name = "others_see") override val othersSee: String? = null,
    @Json(name = "ends_line") val endsLine: String? = null,
    override val problems: List<DealProblemDto> = emptyList(),
    val uses: List<UsedPreferenceDto> = emptyList(),
    val suggestion: SuggestionDto? = null,
) : ReadPermission {
    val terms: DealFields get() = DealFields(rawTerms)

    override fun toString(): String = "FieldsPreview"
}

/** `GET /api/ai/deals/{id}` of something that repeats: its clock and caps, what runs now, and what each one asks for. */
@JsonClass(generateAdapter = true)
data class RepeatPageResponse(
    val id: String,
    /** `buyer`, `helper` or `poster`. */
    val role: String = "",
    val state: String = "",
    val revision: Int = 1,
    val title: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val line: String? = null,
    /** "Every month, until Mar 23" */
    val often: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val summary: List<LabeledValueDto> = emptyList(),
    val promise: String? = null,
    @Json(name = "terms") val rawTerms: Map<String, Any?> = emptyMap(),
    val now: List<RepeatNowDto> = emptyList(),
    val controls: List<AICareControlDto> = emptyList(),
    val history: List<AICareRunDto> = emptyList(),
) {
    val terms: DealFields get() = DealFields(rawTerms)

    override fun toString(): String = "RepeatPage($role, $state)"
}

/** One that it started, with a page of its own. */
@JsonClass(generateAdapter = true)
data class RepeatNowDto(
    @Json(name = "deal_id") val dealId: String,
    val title: String? = null,
    val state: String = "",
    val link: String? = null,
    @Json(name = "ends_line") val endsLine: String? = null,
) {
    override fun toString(): String = "RepeatNow($state)"
}

/** On the page of one that something repeating started: which one, and the way to it. */
@JsonClass(generateAdapter = true)
data class StartedByRepeatDto(
    @Json(name = "deal_id") val dealId: String,
    val title: String = "",
    val line: String = "",
) {
    override fun toString(): String = "StartedByRepeat"
}

/** "Weekend schedule" (10B). The sums, the words and the states are the server's: nothing is added up in the app. */
@JsonClass(generateAdapter = true)
data class WeekendScheduleDto(
    /** "$315 possible · $300 goal" */
    val title: String = "",
    val money: List<LabeledValueDto> = emptyList(),
    val line: String = "",
    val days: List<WeekendDayDto> = emptyList(),
    val note: String = "",
    val button: WeekendButtonDto? = null,
    val breakdown: WeekendBreakdownDto = WeekendBreakdownDto(),
) {
    /** The goal is reached, or there are as many jobs as they wanted: nothing has to be changed. */
    val hasStopped: Boolean get() = line.endsWith("I stopped looking.")

    override fun toString(): String = "WeekendSchedule"
}

@JsonClass(generateAdapter = true)
data class WeekendDayDto(
    /** "Saturday", "Sunday", or "No hour yet". */
    val day: String = "",
    val rows: List<WeekendJobDto> = emptyList(),
    @Json(name = "gap_line") val gapLine: String? = null,
) {
    override fun toString(): String = "WeekendDay"
}

@JsonClass(generateAdapter = true)
data class WeekendJobDto(
    /** `paid`, `done`, `booked`, `waiting`, `suggested` or `problem`: none is ever drawn as another. */
    val state: String = "",
    @Json(name = "gig_id") val gigId: String,
    val title: String = "",
    @Json(name = "time_line") val timeLine: String = "",
    val line: String = "",
    val link: String? = null,
) {
    override fun toString(): String = "WeekendJob($state)"
}

@JsonClass(generateAdapter = true)
data class WeekendButtonDto(val label: String = "", val link: String = "")

@JsonClass(generateAdapter = true)
data class WeekendBreakdownDto(
    val title: String = "",
    val jobs: List<WeekendSumsDto> = emptyList(),
) {
    override fun toString(): String = "WeekendBreakdown"
}

/** What one job leaves. */
@JsonClass(generateAdapter = true)
data class WeekendSumsDto(
    @Json(name = "gig_id") val gigId: String,
    val title: String = "",
    val state: String = "",
    val rows: List<LabeledValueDto> = emptyList(),
) {
    override fun toString(): String = "WeekendSums($state)"
}
