package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.AnswerEndingBody
import app.pantopus.android.data.api.models.gigs.GigCaseOpenedResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionDeleteResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionMutationResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionUpvoteResponse
import app.pantopus.android.data.api.models.gigs.GigStartReminderResponse
import app.pantopus.android.data.api.models.gigs.GigStepResponse
import app.pantopus.android.data.api.models.gigs.OpenCaseBody
import app.pantopus.android.data.api.models.gigs.RebookableGigsResponse
import app.pantopus.android.data.api.models.gigs.ReportProblemBody
import app.pantopus.android.data.api.models.gigs.SuggestEndingBody
import app.pantopus.android.data.api.models.gigs.SuggestNewTimeBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GigExtrasApi
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Thin wrapper around [GigExtrasApi] — Q&A engagement actions, the
 * poster's worker reminder, and the rebookable-helpers rail. View-models
 * own the optimistic state; this layer only marshals the calls.
 */
@Singleton
class GigExtrasRepository
    @Inject
    constructor(
        private val api: GigExtrasApi,
    ) {
        /** `POST /api/gigs/:gigId/questions/:questionId/upvote`. */
        suspend fun upvoteQuestion(
            gigId: String,
            questionId: String,
        ): NetworkResult<GigQuestionUpvoteResponse> = safeApiCall { api.upvoteQuestion(gigId, questionId) }

        /** `POST /api/gigs/:gigId/questions/:questionId/pin` — poster only. */
        suspend fun pinQuestion(
            gigId: String,
            questionId: String,
        ): NetworkResult<GigQuestionMutationResponse> = safeApiCall { api.pinQuestion(gigId, questionId) }

        /** `DELETE /api/gigs/:gigId/questions/:questionId` — asker or poster. */
        suspend fun deleteQuestion(
            gigId: String,
            questionId: String,
        ): NetworkResult<GigQuestionDeleteResponse> = safeApiCall { api.deleteQuestion(gigId, questionId) }

        /** `POST /api/gigs/:gigId/remind-worker` — 15-minute server cooldown. */
        suspend fun remindWorker(gigId: String): NetworkResult<GigStartReminderResponse> = safeApiCall { api.remindWorker(gigId) }

        /** `GET /api/gigs/rebookable` — completed tasks the poster can rebook. */
        suspend fun rebookable(): NetworkResult<RebookableGigsResponse> = safeApiCall { api.rebookable() }

        /** `POST /api/gigs/:gigId/new-time`: the old time stands until the helper says yes. */
        suspend fun suggestNewTime(
            gigId: String,
            start: String,
            note: String?,
        ): NetworkResult<GigStepResponse> = safeApiCall { api.suggestNewTime(gigId, SuggestNewTimeBody(start, note)) }

        /** `POST /api/gigs/:gigId/new-time/:id/answer`: yes, no or withdraw. */
        suspend fun answerNewTime(
            gigId: String,
            id: String,
            answer: String,
        ): NetworkResult<GigStepResponse> = safeApiCall { api.answerNewTime(gigId, id, AnswerEndingBody(answer)) }

        /** `POST /api/gigs/:gigId/problem`: stops the three days and writes to support. */
        suspend fun reportProblem(
            gigId: String,
            message: String,
        ): NetworkResult<GigStepResponse> = safeApiCall { api.reportProblem(gigId, ReportProblemBody(message)) }

        /** `POST /api/gigs/:gigId/problem/case`: a person at Pantopus reads it. [leg]: the stop it is about, pickup or dropoff. */
        suspend fun openCase(
            gigId: String,
            message: String,
            leg: String?,
            requestId: String,
        ): NetworkResult<GigCaseOpenedResponse> = safeApiCall { api.openCase(gigId, OpenCaseBody(message, leg, requestId)) }

        /** `POST /api/gigs/:gigId/ending`: suggests ending a started task. */
        suspend fun suggestEnding(
            gigId: String,
            reason: String,
            note: String?,
        ): NetworkResult<GigStepResponse> = safeApiCall { api.suggestEnding(gigId, SuggestEndingBody(reason, note)) }

        /** `POST /api/gigs/:gigId/ending/answer`: agree, decline or withdraw. */
        suspend fun answerEnding(
            gigId: String,
            answer: String,
        ): NetworkResult<GigStepResponse> = safeApiCall { api.answerEnding(gigId, AnswerEndingBody(answer)) }
    }
