package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.ai.AIMemoryListResponse
import app.pantopus.android.data.api.models.deals.AgainBody
import app.pantopus.android.data.api.models.deals.AgainDto
import app.pantopus.android.data.api.models.deals.ForgottenResponse
import app.pantopus.android.data.api.models.deals.LearningAskAgainBody
import app.pantopus.android.data.api.models.deals.LearningPageResponse
import app.pantopus.android.data.api.models.deals.LearningSourceBody
import app.pantopus.android.data.api.models.deals.PreferenceEditBody
import app.pantopus.android.data.api.models.deals.PreferenceResponse
import app.pantopus.android.data.api.models.deals.SuggestionAnswerBody
import app.pantopus.android.data.api.models.deals.SuggestionAnswerResponse
import app.pantopus.android.data.api.models.deals.SuggestionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.LearningApi
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What Pantopus may learn from, a suggestion, and one remembered preference (docs/product/deal-agent/10-learning-contract.md).
 * Nothing here is kept on the phone: another device may have forgotten it, so every page reads it when it is opened.
 */
@Singleton
@Suppress("TooManyFunctions") // one function per request
class LearningRepository
    @Inject
    constructor(
        private val api: LearningApi,
    ) {
        private val zone: String get() = ZoneId.systemDefault().id

        /** A 404 says why: the switch is off, nothing can be asked any more, or it was forgotten on another device. */
        private suspend fun <T> answered(call: suspend () -> T): NetworkResult<T> = safeApiCall(surfaceNotFoundBody = true, block = call)

        suspend fun page(): NetworkResult<LearningPageResponse> = answered { api.page(zone) }

        suspend fun turn(
            source: String,
            on: Boolean,
        ): NetworkResult<LearningPageResponse> = answered { api.source(source, LearningSourceBody(on)) }

        suspend fun askAgainAbout(id: String): NetworkResult<LearningPageResponse> = answered { api.askAgain(LearningAskAgainBody(id)) }

        /** [answer]: `remember`, `once` or `no`, to exactly what was shown. */
        suspend fun answer(
            suggestion: SuggestionDto,
            answer: String,
        ): NetworkResult<SuggestionAnswerResponse> =
            answered { api.answerSuggestion(SuggestionAnswerBody(suggestion.id, suggestion.seen, answer)) }

        suspend fun answerAgain(
            again: AgainDto,
            answer: String,
            reasons: List<String>,
        ): NetworkResult<AgainDto> = answered { api.answerAgain(AgainBody(again.type, again.id, answer, reasons)) }

        suspend fun takeBackAgain(again: AgainDto): NetworkResult<Unit> = answered { api.takeBackAgain(again.type, again.id) }

        suspend fun preference(memoryId: String): NetworkResult<PreferenceResponse> = answered { api.preference(memoryId, zone) }

        suspend fun edit(
            memoryId: String,
            value: String,
        ): NetworkResult<PreferenceResponse> = answered { api.editPreference(memoryId, PreferenceEditBody(value)) }

        suspend fun keep(memoryId: String): NetworkResult<PreferenceResponse> = answered { api.keepPreference(memoryId) }

        /** Everything that is remembered, preferences as themselves. */
        suspend fun remembered(): NetworkResult<AIMemoryListResponse> = answered { api.memory() }

        suspend fun forget(memoryId: String): NetworkResult<ForgottenResponse> = answered { api.forget(memoryId) }

        suspend fun forgetAll(): NetworkResult<ForgottenResponse> = answered { api.forgetAll() }
    }
