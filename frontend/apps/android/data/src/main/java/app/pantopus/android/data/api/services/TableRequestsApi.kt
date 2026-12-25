package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.tables.AskTableAgainRequest
import app.pantopus.android.data.api.models.tables.AskTableRequest
import app.pantopus.android.data.api.models.tables.CafeAnswerRequest
import app.pantopus.android.data.api.models.tables.CafeTableResponse
import app.pantopus.android.data.api.models.tables.CafeTablesResponse
import app.pantopus.android.data.api.models.tables.TableChangeRequest
import app.pantopus.android.data.api.models.tables.TablePlacesResponse
import app.pantopus.android.data.api.models.tables.TablePreviewDto
import app.pantopus.android.data.api.models.tables.TableRequestResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Tables asked for at a café, from both sides. Route `backend/routes/tableRequests.js`. */
interface TableRequestsApi {
    /** Where this person may ask this business; none when it can't be asked at all. */
    @GET("api/table-requests/places")
    suspend fun places(
        @Query("business_id") businessId: String,
    ): TablePlacesResponse

    /** Sends nothing. */
    @GET("api/table-requests/preview")
    suspend fun preview(
        @Query("business_id") businessId: String,
        @Query("location_id") locationId: String?,
        @Query("at") at: String,
        @Query("people") people: Int,
        @Query("plan_id") planId: String?,
    ): TablePreviewDto

    @POST("api/table-requests")
    suspend fun ask(
        @Body body: AskTableRequest,
    ): TableRequestResponse

    @GET("api/table-requests/{id}")
    suspend fun one(
        @Path("id") id: String,
    ): TableRequestResponse

    /** [move]: `take`, `let-go` or `withdraw`. */
    @POST("api/table-requests/{id}/{move}")
    suspend fun move(
        @Path("id") id: String,
        @Path("move") move: String,
    ): TableRequestResponse

    /** "Take it for 10:00 AM": taken although the plan has changed, so nobody asks about that change again. */
    @POST("api/table-requests/{id}/take")
    suspend fun takeAnyway(
        @Path("id") id: String,
        @Body body: TableChangeRequest,
    ): TableRequestResponse

    /** The same café for the plan's new time, and the old table goes back: both or neither. */
    @POST("api/table-requests/{id}/ask-again")
    suspend fun askAgain(
        @Path("id") id: String,
        @Body body: AskTableAgainRequest,
    ): TableRequestResponse

    /** "Keep it", for a table that doesn't fit its plan any more: nobody is told, and it isn't asked again. */
    @POST("api/table-requests/{id}/keep")
    suspend fun keep(
        @Path("id") id: String,
        @Body body: TableChangeRequest,
    ): TableRequestResponse

    @GET("api/businesses/{businessId}/table-requests")
    suspend fun cafeTables(
        @Path("businessId") businessId: String,
    ): CafeTablesResponse

    @POST("api/businesses/{businessId}/table-requests/{id}/answer")
    suspend fun answer(
        @Path("businessId") businessId: String,
        @Path("id") id: String,
        @Body body: CafeAnswerRequest,
    ): CafeTableResponse
}
