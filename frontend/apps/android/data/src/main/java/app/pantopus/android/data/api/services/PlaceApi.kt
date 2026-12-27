package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.place.AddressCalendarResponse
import app.pantopus.android.data.api.models.place.HomeChangesResponse
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlacePreview
import app.pantopus.android.data.api.models.place.PlaceReadingRequest
import app.pantopus.android.data.api.models.place.PlaceReadingResponse
import app.pantopus.android.data.api.models.place.SetPickupDayRequest
import app.pantopus.android.data.api.models.place.TaxAppealPage
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming
import retrofit2.http.Tag

/**
 * Place Intelligence endpoints — the living dashboard
 * (`backend/routes/placeIntelligence.js`) and the anonymous T0
 * preview (`backend/routes/public.js`).
 */
interface PlaceApi {
    /**
     * The grouped section envelopes for a saved/claimed/verified place
     * (T1–T4; tier and per-section gating resolved server-side). Pass
     * `sections` as a comma-joined id list to lazy-load a subset (e.g.
     * a detail page refreshing only its own group); null ⇒ the full
     * launch set. Route `backend/routes/placeIntelligence.js:37`.
     *
     * Every request carries `ballot=1`, the client opt-in for the Ballot P0
     * payload (the server adds the `civic_election` card and `civic_districts`
     * governments only when it is present and `ballot_p0` is on for the
     * viewer), so a build without Ballot never sees Ballot semantics. `vocabulary=2` asks for
     * where a Home's record came from, once it says.
     */
    @GET("api/homes/{id}/intelligence?ballot=1&vocabulary=2")
    suspend fun intelligence(
        @Path("id") homeId: String,
        @Query("sections") sections: String? = null,
    ): PlaceIntelligence

    /**
     * What changed at this Home since [since], this account's last visit (TPR contract §7): real, dated changes, newest
     * first. No [since] (a first visit) answers nothing; an older server answers 404.
     */
    @GET("api/homes/{id}/changes")
    suspend fun homeChanges(
        @Path("id") homeId: String,
        @Query("since") since: String?,
    ): HomeChangesResponse

    /** [intelligence] for the screens' store: sends the stored ETag; a 304 means the stored copy is current. */
    @GET("api/homes/{id}/intelligence?ballot=1&vocabulary=2")
    suspend fun intelligenceConditional(
        @Path("id") homeId: String,
        @Query("sections") sections: String?,
        @Header("If-None-Match") etag: String?,
    ): Response<PlaceIntelligence>

    /**
     * The anonymous, address-only T0 preview — no account required,
     * non-persistent (no DB writes). Returns the free Band-A subset
     * live (flood, density bucket, area teaser) with everything
     * recurring or exact as a locked descriptor. Five lookups a day
     * (`placeLookupLimiter`): per account when signed in (the auth
     * interceptor sends the token), else per network; a 429 carries the
     * sentence to show. Route `backend/routes/public.js:704`.
     */
    @GET("api/public/place")
    suspend fun publicPreview(
        @Query("address") address: String,
    ): PlacePreview

    /**
     * Pantopus AI's reading of a lookup (LOOKUPORDER 5.1), for an address this network looked up in the last ten
     * minutes. No account. 404 off, 409 not looked up here, 429 over the day's readings, 502 no reading.
     * Route `backend/routes/public.js:1292`.
     */
    @POST("api/public/place/reading")
    suspend fun publicReading(
        @Body body: PlaceReadingRequest,
    ): PlaceReadingResponse

    // ─── Address calendar (Wedge v2 D6) ────────────────────────

    /** `GET /api/homes/:id/calendar` — route `backend/routes/addressCalendar.js:41`. */
    @GET("api/homes/{id}/calendar")
    suspend fun addressCalendar(
        @Path("id") homeId: String,
    ): AddressCalendarResponse

    /** `PUT /api/homes/:id/calendar/pickup-day` — route `backend/routes/addressCalendar.js:53`. */
    @PUT("api/homes/{id}/calendar/pickup-day")
    suspend fun setPickupDay(
        @Path("id") homeId: String,
        @Body body: SetPickupDayRequest,
        @Tag dispatchGuard: AuthenticatedDispatchGuard? = null,
    ): AddressCalendarResponse

    /** `DELETE /api/homes/:id/calendar/pickup-day[?expected_version=]` — route `backend/routes/addressCalendar.js`. */
    @DELETE("api/homes/{id}/calendar/pickup-day")
    suspend fun clearPickupDay(
        @Path("id") homeId: String,
        @Query("expected_version") expectedVersion: String? = null,
        @Tag dispatchGuard: AuthenticatedDispatchGuard? = null,
    ): AddressCalendarResponse

    // ─── Tax appeal ────────────────────────────────────────────

    /**
     * "Tax appeal" for a home of the person's: their default one without [homeId]. [noticeDate] is the date to file by on
     * their own notice, YYYY-MM-DD. Route `backend/routes/taxAppeal.js:20`.
     */
    @GET("api/tax-appeal")
    suspend fun taxAppeal(
        @Query("home_id") homeId: String?,
        @Query("notice_date") noticeDate: String?,
    ): TaxAppealPage

    /** The appeal packet (a PDF) for the person who bought it: that year's, or their latest. Route `backend/routes/home.js:5945`. */
    @Headers("Cache-Control: no-store")
    @Streaming
    @GET("api/homes/{id}/appeal-packet/pdf")
    suspend fun appealPacketPdf(
        @Path("id") homeId: String,
        @Query("value_year") valueYear: Int?,
    ): ResponseBody
}
