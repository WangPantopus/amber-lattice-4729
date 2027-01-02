package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.scheduling.WalkInLineDto
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * The walk-in line of a shop, for whoever manages its bookings. Every change answers the whole line. 404: this server has none.
 * Routes `backend/routes/scheduling.js`.
 */
interface WalkInLineApi {
    /** Without a place, the business's main one. */
    @GET("api/scheduling/walk-in-line")
    suspend fun line(
        @Query("owner_type") ownerType: String,
        @Query("owner_id") ownerId: String,
        @Query("location_id") placeId: String?,
    ): WalkInLineDto

    /** Somebody who came in, at the end of the line. */
    @POST("api/scheduling/walk-in-line")
    suspend fun add(
        @Body body: RequestBody,
    ): WalkInLineDto

    /** `call` books them from the next full minute, `skip` puts them behind the next person, `remove` takes them off. */
    @POST("api/scheduling/walk-in-line/{id}/{change}")
    suspend fun change(
        @Path("id") id: String,
        @Path("change") change: String,
        @Body body: RequestBody,
    ): WalkInLineDto

    @PUT("api/scheduling/walk-in-line/settings")
    suspend fun set(
        @Body body: RequestBody,
    ): WalkInLineDto
}
