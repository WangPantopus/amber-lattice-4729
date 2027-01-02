package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.crewday.CrewCalendarLinkDto
import app.pantopus.android.data.api.models.crewday.CrewCalendarsDto
import app.pantopus.android.data.api.models.crewday.CrewScheduleDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Several teams of one crew: who and what each has, and its schedule. Route `backend/routes/crewDays.js`, at `/api/crew-days`. */
interface CrewTeamsApi {
    @GET("api/crew-days/business/{businessId}/teams")
    suspend fun teams(
        @Path("businessId") businessId: String,
    ): CrewTeamsDto

    @GET("api/crew-days/business/{businessId}/calendars")
    suspend fun calendars(
        @Path("businessId") businessId: String,
    ): CrewCalendarsDto

    @POST("api/crew-days/business/{businessId}/calendars")
    suspend fun connectCalendar(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): CrewCalendarLinkDto

    @POST("api/crew-days/business/{businessId}/calendars/{id}/refresh")
    suspend fun refreshCalendar(
        @Path("businessId") businessId: String,
        @Path("id") id: String,
    ): CrewCalendarsDto

    @DELETE("api/crew-days/business/{businessId}/calendars/{id}")
    suspend fun disconnectCalendar(
        @Path("businessId") businessId: String,
        @Path("id") id: String,
    ): CrewCalendarsDto

    @GET("api/crew-days/business/{businessId}/schedule")
    suspend fun schedule(
        @Path("businessId") businessId: String,
        @Query("from") from: String,
        @Query("days") days: Int,
    ): CrewScheduleDto

    /** [what]: `teams`, `equipment` or `barriers`. With an `id` of the app's own, a second tap makes no second one. */
    @POST("api/crew-days/business/{businessId}/{what}")
    suspend fun add(
        @Path("businessId") businessId: String,
        @Path("what") what: String,
        @Body body: RequestBody,
    ): CrewTeamsDto

    @PATCH("api/crew-days/business/{businessId}/{what}/{id}")
    suspend fun change(
        @Path("businessId") businessId: String,
        @Path("what") what: String,
        @Path("id") id: String,
        @Body body: RequestBody,
    ): CrewTeamsDto

    @DELETE("api/crew-days/business/{businessId}/{what}/{id}")
    suspend fun remove(
        @Path("businessId") businessId: String,
        @Path("what") what: String,
        @Path("id") id: String,
    ): CrewTeamsDto
}
