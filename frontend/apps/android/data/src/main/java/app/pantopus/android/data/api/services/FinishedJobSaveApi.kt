package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.homes.FinishedJobSaveBody
import app.pantopus.android.data.api.models.homes.FinishedJobSaveDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** A finished job into a home's record, only when its person asks. */
interface FinishedJobSaveApi {
    /** The homes a finished task can be saved to; with [homeId], everything that would be saved there. Route `backend/routes/gigs.js`. */
    @GET("api/gigs/{id}/home-save")
    suspend fun task(
        @Path("id") gigId: String,
        @Query("home_id") homeId: String? = null,
    ): FinishedJobSaveDto

    /** Saves what was read, once. Route `backend/routes/gigs.js`. */
    @POST("api/gigs/{id}/home-save")
    suspend fun saveTask(
        @Path("id") gigId: String,
        @Body body: FinishedJobSaveBody,
    ): FinishedJobSaveDto

    /** Everything that would be saved of a finished request. Route `backend/routes/dispatch.js`. */
    @GET("api/dispatch/{id}/home-save")
    suspend fun request(
        @Path("id") dispatchId: String,
    ): FinishedJobSaveDto

    /** Saves what was read, once. Route `backend/routes/dispatch.js`. */
    @POST("api/dispatch/{id}/home-save")
    suspend fun saveRequest(
        @Path("id") dispatchId: String,
        @Body body: FinishedJobSaveBody,
    ): FinishedJobSaveDto
}
