package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.week.WeekAddBody
import app.pantopus.android.data.api.models.week.WeekAskBody
import app.pantopus.android.data.api.models.week.WeekDto
import app.pantopus.android.data.api.models.week.WeekMineBody
import app.pantopus.android.data.api.models.week.WeekNotNowBody
import app.pantopus.android.data.api.models.week.WeekUndoBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Query

/**
 * "Your week" (`your_week`; docs/product/autopilot-v2/12-your-week-contract.md). Route `backend/routes/week.js`; every
 * one answers `404` while the switch is off, and every tap but [notNow] answers the whole page, as it is now.
 */
interface WeekApi {
    /** The page. It changes nothing in the household. */
    @GET("api/ai/week")
    suspend fun week(
        @Query("home_id") homeId: String?,
        @Query("device_time_zone") zone: String,
        @Header("If-None-Match") etag: String?,
    ): Response<WeekDto>

    /** The ticked jobs, as tasks of the household. Pressed twice, it adds none twice. */
    @POST("api/ai/week/add")
    suspend fun add(
        @Query("device_time_zone") zone: String,
        @Body body: WeekAddBody,
    ): WeekDto

    @POST("api/ai/week/undo")
    suspend fun undo(
        @Query("device_time_zone") zone: String,
        @Body body: WeekUndoBody,
    ): WeekDto

    /** Sends the message that was on the screen, if it is still true. */
    @POST("api/ai/week/ask")
    suspend fun ask(
        @Query("device_time_zone") zone: String,
        @Body body: WeekAskBody,
    ): WeekDto

    /** "I'll do it": the question is closed and nothing is sent. */
    @POST("api/ai/week/mine")
    suspend fun mine(
        @Query("device_time_zone") zone: String,
        @Body body: WeekMineBody,
    ): WeekDto

    /** It leaves Needs you for this week; the page stays. */
    @POST("api/ai/week/not-now")
    suspend fun notNow(
        @Body body: WeekNotNowBody,
    ): Unit
}
