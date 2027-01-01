package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.support.SupportFeedbackRequest
import app.pantopus.android.data.api.models.support.SupportFeedbackResponse
import retrofit2.http.Body
import retrofit2.http.POST

/**
 * In-app feedback (Settings → Help → Send feedback). Mounted at `/api/support`, so the concrete path is
 * `/api/support/feedback` (`backend/routes/supportFeedback.js`).
 */
interface SupportFeedbackApi {
    /**
     * `POST /api/support/feedback` — send feedback, report a problem, or raise a child safety concern to the team.
     * Route `backend/routes/supportFeedback.js`. `201 { received }` on success; `503 { error }` when the email
     * could not be delivered (the person keeps their text and retries); `429` after five sends in an hour.
     */
    @POST("api/support/feedback")
    suspend fun sendFeedback(
        @Body body: SupportFeedbackRequest,
    ): SupportFeedbackResponse
}
