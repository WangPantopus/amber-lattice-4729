package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.insights.InsightCameBody
import app.pantopus.android.data.api.models.insights.InsightPageResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.QueryMap

/** A person's own insights (`backend/routes/insights.js`). Each answers a whole page, for its owner alone. */
interface OwnInsightsApi {
    /**
     * `GET /api/insights/<path>` — "money", "post/<id>", "moment/<id>", "plan/<id>", "listing/<id>", "listings",
     * "task/<id>" or "tasks", with the query its tab names (`period=last`, `view=did`).
     */
    @GET("api/insights/{path}")
    suspend fun page(
        @Path("path", encoded = true) path: String,
        @QueryMap query: Map<String, String>,
    ): InsightPageResponse

    /** `POST /api/insights/plan/:id/came` — "How many people came?", once, for the plan's host. */
    @POST("api/insights/plan/{id}/came")
    suspend fun cameToPlan(
        @Path("id") id: String,
        @Body body: InsightCameBody,
    ): InsightPageResponse
}
