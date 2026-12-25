package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.away.AwayPageDto
import app.pantopus.android.data.api.models.away.AwayTapBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Home while you're away. Route `backend/routes/away.js`; `404 AWAY_OFF` while the switch is off. */
interface AwayApi {
    /** It never changes anything. [id]: which trip, for somebody with dates for two homes. */
    @GET("api/ai/away")
    suspend fun page(
        @Query("id") id: String? = null,
    ): AwayPageDto

    /** [what]: `ask`, `hide`, `show`, `pause` or `done`. Each answers with the whole page again. */
    @POST("api/ai/away/{what}")
    suspend fun tap(
        @Path("what") what: String,
        @Body body: AwayTapBody,
    ): AwayPageDto
}
