package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessFeatureFlagResponse
import app.pantopus.android.data.api.models.scheduling.AskNewTimeRequest
import app.pantopus.android.data.api.models.scheduling.BookingDayResponse
import app.pantopus.android.data.api.models.scheduling.NewTimesRequest
import app.pantopus.android.data.api.models.scheduling.NewTimesResponse
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** A business moves the visits of a day that can't happen. Routes `backend/routes/scheduling.js`. */
interface BookingDayApi {
    /** Customers can answer about another time. Anything but a clear true is off. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/booking_new_time")
    suspend fun flag(): BusinessFeatureFlagResponse

    /** That day's visits, and those whose customers were asked to leave it. */
    @GET("api/scheduling/bookings/day")
    suspend fun day(
        @Query("owner_type") ownerType: String,
        @Query("owner_id") ownerId: String,
        @Query("date") date: String,
        @Query("tz") tz: String,
    ): BookingDayResponse

    /** The nearest free times after that day. Nothing moves and nobody is asked. */
    @POST("api/scheduling/bookings/new-times")
    suspend fun newTimes(
        @Body body: NewTimesRequest,
    ): NewTimesResponse

    /** Asks the visit's customer. The same time again asks nobody twice. */
    @POST("api/scheduling/bookings/{id}/propose-reschedule")
    suspend fun ask(
        @Path("id") bookingId: String,
        @Query("owner_type") ownerType: String,
        @Query("owner_id") ownerId: String,
        @Body body: AskNewTimeRequest,
    ): ResponseBody
}
