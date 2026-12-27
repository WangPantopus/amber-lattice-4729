package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.calls.CallAvailabilityResponse
import app.pantopus.android.data.api.models.calls.CallConnectionResponse
import app.pantopus.android.data.api.models.calls.CallDeviceBody
import app.pantopus.android.data.api.models.calls.CallDeviceResponse
import app.pantopus.android.data.api.models.calls.CallEndBody
import app.pantopus.android.data.api.models.calls.CallEndpointBody
import app.pantopus.android.data.api.models.calls.CallResponse
import app.pantopus.android.data.api.models.calls.CallStartBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/** Voice calls between two people — route `backend/routes/calls.js`, mounted at `/api/calls`. */
interface CallsApi {
    /** Whether a one-to-one chat offers the phone button. Route `backend/routes/calls.js:62`. */
    @GET("api/calls/availability")
    suspend fun availability(
        @Query("user_id") userId: String,
    ): CallAvailabilityResponse

    /** Call someone. Route `backend/routes/calls.js:78`. */
    @POST("api/calls")
    suspend fun start(
        @Body body: CallStartBody,
    ): CallConnectionResponse

    /** How a call stands. Route `backend/routes/calls.js:82`. */
    @GET("api/calls/{id}")
    suspend fun call(
        @Path("id") id: String,
    ): CallResponse

    /** This device takes the call. Route `backend/routes/calls.js:84`. */
    @POST("api/calls/{id}/answer")
    suspend fun answer(
        @Path("id") id: String,
        @Body body: CallEndpointBody,
    ): CallConnectionResponse

    /** Cancel, decline or hang up. Route `backend/routes/calls.js:88`. */
    @POST("api/calls/{id}/end")
    suspend fun end(
        @Path("id") id: String,
        @Body body: CallEndBody,
    ): CallResponse

    /** This installation can take calls. Route `backend/routes/calls.js:67`. */
    @PUT("api/calls/device")
    suspend fun registerDevice(
        @Body body: CallDeviceBody,
    ): CallDeviceResponse
}
