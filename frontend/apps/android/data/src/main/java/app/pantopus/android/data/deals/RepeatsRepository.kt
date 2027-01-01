package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.models.deals.RepeatPageResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.LearningApi
import app.pantopus.android.data.gigs.GigAdultAsk
import com.squareup.moshi.Moshi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** What a form asks the server to read back. The same twice is the same reading. */
data class FieldsAsk(
    /** `buyer`, `helper` or `poster`. */
    val role: String,
    val terms: DealFields,
    /** "Repeat this": its clock and its caps, or null for one search. */
    val repeat: DealFields? = null,
    /** The one that is being changed. */
    val ruleId: String? = null,
    val revision: Int? = null,
) {
    override fun toString(): String = "FieldsAsk($role)"
}

/**
 * "Repeat this" and "Plan my weekend" (docs/product/deal-agent/10-learning-contract.md, sections 8 and 9). Turning one on is
 * [DealsRepository.save] with the card of a reading, as for any deal.
 */
@Singleton
class RepeatsRepository
    @Inject
    constructor(
        private val api: LearningApi,
        private val adultAsk: GigAdultAsk,
        moshi: Moshi,
    ) {
        private val terms = moshi.adapter(DealTermsDto::class.java)

        /** What was handed over for a search for work, as that form keeps it. */
        fun asTerms(fields: DealFields): DealTermsDto? = runCatching { terms.fromJsonValue(fields.toMap()) }.getOrNull()

        /** [asksAge]: after a tap on the form's button; a form that only reads its terms back never asks. */
        suspend fun preview(
            ask: FieldsAsk,
            asksAge: Boolean = false,
        ): NetworkResult<FieldsPreviewResponse> {
            val first = safeApiCall { api.preview(ask.toBody()) }
            val question = (first as? NetworkResult.Success)?.data?.problems?.firstOrNull { it.code == GigAdultAsk.ADULT_CONFIRM_NEEDED }
            if (!asksAge || question == null || !adultAsk.confirmed(question.line)) return first
            return safeApiCall { api.preview(ask.toBody()) }
        }

        suspend fun page(id: String): NetworkResult<RepeatPageResponse> = safeApiCall { api.repeatPage(id) }

        /** Written by hand, because a field that is `null` says "none" and one that isn't there lets a preference stand in. */
        private fun FieldsAsk.toBody() =
            JSONObject()
                .put("role", role)
                .put("terms", JSONObject(terms.toMap()))
                .put("device_time_zone", ZoneId.systemDefault().id)
                .apply {
                    this@toBody.repeat?.let { put("repeat", JSONObject(it.toMap())) }
                    ruleId?.let { put("rule_id", it) }
                    revision?.let { put("revision", it) }
                }.toString()
                .toRequestBody("application/json".toMediaType())
    }
