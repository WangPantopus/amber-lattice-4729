package app.pantopus.android.data.support

import app.pantopus.android.data.api.models.support.SupportFeedbackRequest
import app.pantopus.android.data.api.models.support.SupportFeedbackResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.SupportFeedbackApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps the in-app feedback endpoint in the [NetworkResult] taxonomy. */
@Singleton
class SupportFeedbackRepository
    @Inject
    constructor(
        private val api: SupportFeedbackApi,
    ) {
        /** `POST /api/support/feedback` — route `backend/routes/supportFeedback.js`. */
        suspend fun send(body: SupportFeedbackRequest): NetworkResult<SupportFeedbackResponse> = safeApiCall { api.sendFeedback(body) }
    }
