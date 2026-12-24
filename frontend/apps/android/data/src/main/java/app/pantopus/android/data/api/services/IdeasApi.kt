package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.api.models.ideas.IdeaRequest
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST

/** "Finding things" (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md). */
interface IdeasApi {
    /** One idea, or why there is none; its status and `Retry-After` are read as they come. Route `backend/routes/ideas.js`. */
    @POST("api/ideas")
    suspend fun find(
        @Body body: IdeaRequest,
    ): Response<IdeaAnswerDto>
}
