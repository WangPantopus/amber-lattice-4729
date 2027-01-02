package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.AssistantPauseDto
import app.pantopus.android.data.api.models.businesses.AssistantPauseRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemsResponse
import app.pantopus.android.data.api.models.businesses.BusinessDashboardResponse
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessEndorsementsDto
import app.pantopus.android.data.api.models.businesses.BusinessFollowResponse
import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocalPotentialResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationHoursResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationRemovedResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationUpdateResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationsResponse
import app.pantopus.android.data.api.models.businesses.BusinessMutationMessageResponse
import app.pantopus.android.data.api.models.businesses.BusinessNeedsYouDto
import app.pantopus.android.data.api.models.businesses.BusinessOwnerReviewsResponse
import app.pantopus.android.data.api.models.businesses.BusinessPublicEventRequest
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.businesses.BusinessReviewRespondRequest
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursResponse
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullRequest
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullResponse
import app.pantopus.android.data.api.models.businesses.CreateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.EndorseBusinessRequest
import app.pantopus.android.data.api.models.businesses.MyBusinessesResponse
import app.pantopus.android.data.api.models.businesses.MyEndorsementsDto
import app.pantopus.android.data.api.models.businesses.OwnerLetterDto
import app.pantopus.android.data.api.models.businesses.OwnerLetterRequest
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursRequest
import app.pantopus.android.data.api.models.businesses.StartBusinessInquiryRequest
import app.pantopus.android.data.api.models.businesses.StartBusinessInquiryResponse
import app.pantopus.android.data.api.models.businesses.UpdateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessRequest
import app.pantopus.android.data.api.models.businesses.UsernameAvailabilityDto
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Headers
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Owner / staff endpoints under the `/api/businesses/` namespace. Distinct from
 * [BusinessDiscoveryApi] which covers public search / nearby.
 *
 * T6.3f / P14 — `myBusinesses()` backs the My businesses screen.
 * P1.6 — `business()` + `publicBusiness()` back the Business Profile screen.
 *
 * The visitor, location, and review routes live on [BusinessVisitorApi] /
 * [BusinessLocationsApi] / [BusinessReviewsApi] so each interface stays one
 * cohesive surface; callers (and `NetworkModule`) keep depending on this one
 * type.
 */
@Suppress("TooManyFunctions") // Keep the existing owner lifecycle operations on one API.
interface BusinessesApi :
    BusinessVisitorApi,
    BusinessLocationsApi,
    BusinessReviewsApi {
    /**
     * `GET /api/businesses/my-businesses` — every business the current
     * user owns or staffs (via BusinessSeat or legacy BusinessTeam).
     * Route `backend/routes/businesses.js:682`.
     */
    @GET("api/businesses/my-businesses")
    suspend fun myBusinesses(): MyBusinessesResponse

    /** [myBusinesses] for the screens' store: sends the stored ETag; a 304 means the copy is current. */
    @GET("api/businesses/my-businesses")
    suspend fun myBusinessesConditional(
        @Header("If-None-Match") etag: String?,
    ): Response<MyBusinessesResponse>

    /**
     * `GET /api/businesses/:businessId` — authenticated detail fetch.
     * Returns `business + profile + locations + access`. The `access`
     * block tells the caller whether the viewer owns / staffs the
     * business; for a non-owning viewer the rest of the response still
     * renders. Route `backend/routes/businesses.js:912`.
     */
    @GET("api/businesses/{businessId}")
    suspend fun business(
        @Path("businessId") businessId: String,
    ): BusinessDetailResponse

    /**
     * `GET /api/businesses/:businessId/dashboard` — the owner-scoped fetch:
     * publish state, edit recency, and the onboarding checklist behind the
     * owner dashboard's profile-strength card. 403s for a viewer with no
     * access. Route `backend/routes/businesses.js:979`.
     */
    @GET("api/businesses/{businessId}/dashboard")
    suspend fun dashboard(
        @Path("businessId") businessId: String,
    ): BusinessDashboardResponse

    /**
     * `GET /api/businesses/:businessId/needs-you` — what waits for this member at the business, in one list, by what their
     * role may open at this read. 403 without a role there. Route `backend/routes/businesses.js:1680`.
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/needs-you")
    suspend fun needsYou(
        @Path("businessId") businessId: String,
    ): BusinessNeedsYouDto

    /**
     * `GET /api/businesses/:businessId/catalog/items` — the owner/staff
     * catalog list (requires `catalog.view`). Unlike [publicBusiness] this
     * answers before the profile is published, so the editor's setup
     * checklist can tick "Services" on a never-published business.
     * Route `backend/routes/businesses.js:2386`.
     */
    @GET("api/businesses/{businessId}/catalog/items")
    suspend fun catalogItems(
        @Path("businessId") businessId: String,
    ): BusinessCatalogItemsResponse

    /**
     * `GET /api/businesses/:businessId/insights` — owner analytics behind the dashboard's "This week" tiles and the
     * Insights screen. `period` is `7d | 30d | 90d`; `refresh=1` (pull-to-refresh) skips the server's 60-second cache.
     * `insights.view`. Route `backend/routes/businesses.js:4506` (Wave F: `backend/services/businessInsights/`).
     * Not cached on the device: the numbers are per person (finance isolation) and must not outlive the screen.
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/insights")
    suspend fun insights(
        @Path("businessId") businessId: String,
        @Query("period") period: String = "30d",
        @Query("refresh") refresh: Int? = null,
    ): BusinessInsightsResponse

    /**
     * `GET /api/businesses/:businessId/local-potential` — Wave F banded verified-home reach (§4.3). `insights.view`.
     * The Insights screen reads it only when the insights answer's `local_potential` section came back empty.
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/local-potential")
    suspend fun localPotential(
        @Path("businessId") businessId: String,
    ): BusinessLocalPotentialResponse

    /**
     * `GET /api/businesses/:businessId/owner-letter` — how often the letter about the business comes to its owner's Mail, and
     * whether this person is that owner (`insights.view`). Route `backend/routes/businesses.js`.
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/owner-letter")
    suspend fun ownerLetter(
        @Path("businessId") businessId: String,
    ): OwnerLetterDto

    /** `PATCH /api/businesses/:businessId/owner-letter` — `weekly`, `monthly` or `off`; only the owner it comes to. */
    @PATCH("api/businesses/{businessId}/owner-letter")
    suspend fun setOwnerLetter(
        @Path("businessId") businessId: String,
        @Body body: OwnerLetterRequest,
    ): OwnerLetterDto

    /** `GET /api/businesses/:businessId/assistant-pause` (`profile.edit`). Route `backend/routes/businesses.js`. */
    @GET("api/businesses/{businessId}/assistant-pause")
    suspend fun assistantPause(
        @Path("businessId") businessId: String,
    ): AssistantPauseDto

    /** Pauses or resumes it for the whole team; same route file. */
    @PATCH("api/businesses/{businessId}/assistant-pause")
    suspend fun setAssistantPause(
        @Path("businessId") businessId: String,
        @Body body: AssistantPauseRequest,
    ): AssistantPauseDto

    /**
     * `PATCH /api/businesses/:businessId` — update business profile fields.
     * Route `backend/routes/businesses.js:1134`.
     */
    @PATCH("api/businesses/{businessId}")
    suspend fun updateBusiness(
        @Path("businessId") businessId: String,
        @Body body: UpdateBusinessRequest,
    ): BusinessMutationMessageResponse

    /**
     * `POST /api/businesses/:businessId/publish` — publish the business
     * profile. Route `backend/routes/businesses.js:1350`.
     */
    @POST("api/businesses/{businessId}/publish")
    suspend fun publishBusiness(
        @Path("businessId") businessId: String,
    ): BusinessMutationMessageResponse

    /**
     * `POST /api/businesses/:businessId/unpublish` — take the page offline;
     * Publish brings it back. Route `backend/routes/businesses.js:1736`.
     */
    @POST("api/businesses/{businessId}/unpublish")
    suspend fun unpublishBusiness(
        @Path("businessId") businessId: String,
    ): BusinessMutationMessageResponse

    /** Owner-only closure: unpublish the business and deactivate team access. */
    @DELETE("api/businesses/{businessId}")
    suspend fun closeBusiness(
        @Path("businessId") businessId: String,
    ): BusinessMutationMessageResponse

    /**
     * `GET /api/businesses/check-username` — username availability check
     * (no auth). Returns `{ available, reason? }`.
     * Route `backend/routes/businesses.js:358`.
     */
    @GET("api/businesses/check-username")
    suspend fun checkUsername(
        @Query("username") username: String,
    ): UsernameAvailabilityDto

    /**
     * `POST /api/businesses/create-full` — atomic create with optional
     * location + hours. Route `backend/routes/businesses.js:554`.
     */
    @POST("api/businesses/create-full")
    suspend fun createBusinessFull(
        @Body body: CreateBusinessFullRequest,
    ): CreateBusinessFullResponse
}

/**
 * Visitor-side routes: the public profile fetch plus the two things a
 * non-owner can do with a business (follow it, open an inquiry chat).
 * Inherited by [BusinessesApi].
 */
interface BusinessVisitorApi {
    /**
     * `GET /api/businesses/public/:username` — unauthenticated public
     * view. Used by the Business Profile screen to fold in `hours` +
     * `catalog` once the username is known from the detail fetch. 404s
     * for unpublished businesses; the repository absorbs that silently.
     * Route `backend/routes/businesses.js:3277`.
     */
    @GET("api/businesses/public/{username}")
    suspend fun publicBusiness(
        @Path("username") username: String,
        /**
         * Wave F: where an app's open of the page came from (allowlisted server-side). With it, the read counts one
         * page view from there; without it nothing is counted (the owner's own screens, a map card, a quiet refresh).
         */
        @Query("source") source: String? = null,
    ): BusinessPublicResponse

    /**
     * `POST /api/businesses/:businessId/public-events` — Wave F privacy-safe funnel beacon (§4.1): a map card opened
     * or a page button tapped. The server stores no viewer identity and answers 204. Fire-and-forget.
     */
    @POST("api/businesses/{businessId}/public-events")
    suspend fun publicEvent(
        @Path("businessId") businessId: String,
        @Body body: BusinessPublicEventRequest,
    ): Response<Unit>

    /**
     * `POST /api/businesses/:businessId/follow` — save/follow a public
     * business. Route `backend/routes/businesses.js:3621`.
     */
    @POST("api/businesses/{businessId}/follow")
    suspend fun follow(
        @Path("businessId") businessId: String,
    ): BusinessFollowResponse

    /** `DELETE /api/businesses/:businessId/follow` — stop following. Route `backend/routes/businesses.js:4280`. */
    @DELETE("api/businesses/{businessId}/follow")
    suspend fun unfollow(
        @Path("businessId") businessId: String,
    ): BusinessFollowResponse

    /** `GET /api/businesses/:businessId/follow/status`. Route `backend/routes/businesses.js:4301`. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/follow/status")
    suspend fun followStatus(
        @Path("businessId") businessId: String,
    ): BusinessFollowResponse

    /** `GET /api/businesses/:businessId/endorsements`. Route `backend/routes/businessDiscovery.js:1161`. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/endorsements")
    suspend fun endorsements(
        @Path("businessId") businessId: String,
    ): BusinessEndorsementsDto

    /** `GET /api/businesses/:businessId/endorsements/mine`. Route `backend/routes/businessDiscovery.js:1377`. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/endorsements/mine")
    suspend fun myEndorsements(
        @Path("businessId") businessId: String,
    ): MyEndorsementsDto

    /** `POST /api/businesses/:businessId/endorsements`: once per home and category; the server says who may. */
    @POST("api/businesses/{businessId}/endorsements")
    suspend fun endorse(
        @Path("businessId") businessId: String,
        @Body body: EndorseBusinessRequest,
    ): Response<Unit>

    /** `DELETE /api/businesses/:businessId/endorsements/:category`: takes it back. */
    @DELETE("api/businesses/{businessId}/endorsements/{category}")
    suspend fun retractEndorsement(
        @Path("businessId") businessId: String,
        @Path("category") category: String,
    ): Response<Unit>

    /**
     * `POST /api/businesses/:businessId/inbox/start` — open (or resume) a
     * direct inquiry chat with a business. Body `{ subject? }`; returns
     * `{ roomId, existing }`. Route `backend/routes/businesses.js:3939`.
     */
    @POST("api/businesses/{businessId}/inbox/start")
    suspend fun startInquiry(
        @Path("businessId") businessId: String,
        @Body body: StartBusinessInquiryRequest,
    ): StartBusinessInquiryResponse
}

/**
 * Location + weekly-hours routes under `/api/businesses/:businessId/locations`.
 * Inherited by [BusinessesApi] — Retrofit builds one proxy over the whole
 * hierarchy, so there is still a single `BusinessesApi` binding in DI.
 */
interface BusinessLocationsApi {
    /** `POST /api/businesses/:businessId/locations` — adds a location after the server's address checks. */
    @POST("api/businesses/{businessId}/locations")
    suspend fun createLocation(
        @Path("businessId") businessId: String,
        @Body body: CreateBusinessLocationRequest,
    ): BusinessLocationUpdateResponse

    /**
     * `GET /api/businesses/:businessId/locations` — owner/staff list of
     * active locations. Route `backend/routes/businesses.js:1742`.
     */
    @GET("api/businesses/{businessId}/locations")
    suspend fun locations(
        @Path("businessId") businessId: String,
    ): BusinessLocationsResponse

    /**
     * `GET /api/businesses/:businessId/locations/:locationId/hours` —
     * weekly hours for a location. Route `backend/routes/businesses.js:2084`.
     */
    @GET("api/businesses/{businessId}/locations/{locationId}/hours")
    suspend fun locationHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
    ): BusinessLocationHoursResponse

    /**
     * `PUT /api/businesses/:businessId/locations/:locationId/hours` — bulk
     * replace weekly hours. Route `backend/routes/businesses.js:2023`.
     */
    @PUT("api/businesses/{businessId}/locations/{locationId}/hours")
    suspend fun setLocationHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
        @Body body: SetBusinessHoursRequest,
    ): BusinessLocationHoursResponse

    /**
     * `PATCH /api/businesses/:businessId/locations/:locationId` — update a
     * location row. Route `backend/routes/businesses.js:1776`.
     */
    @PATCH("api/businesses/{businessId}/locations/{locationId}")
    suspend fun updateLocation(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
        @Body body: UpdateBusinessLocationRequest,
    ): BusinessLocationUpdateResponse

    /** `DELETE /api/businesses/:businessId/locations/:locationId`: removed; the next one becomes the main one. */
    @DELETE("api/businesses/{businessId}/locations/{locationId}")
    suspend fun deleteLocation(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
    ): BusinessLocationRemovedResponse

    /** `GET …/locations/:locationId/special-hours`: its holiday hours, past ones too. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/locations/{locationId}/special-hours")
    suspend fun specialHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
    ): BusinessSpecialHoursResponse

    /** `POST …/special-hours`: one day, or with `end_date` each day up to it. The body's nulls are sent, so it is JSON made here. */
    @POST("api/businesses/{businessId}/locations/{locationId}/special-hours")
    suspend fun addSpecialHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
        @Body body: RequestBody,
    )

    /** `PATCH …/special-hours/:shId`: what isn't sent stays, and a null time clears it. */
    @PATCH("api/businesses/{businessId}/locations/{locationId}/special-hours/{id}")
    suspend fun updateSpecialHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
        @Path("id") id: String,
        @Body body: RequestBody,
    )

    @DELETE("api/businesses/{businessId}/locations/{locationId}/special-hours/{id}")
    suspend fun deleteSpecialHours(
        @Path("businessId") businessId: String,
        @Path("locationId") locationId: String,
        @Path("id") id: String,
    ): BusinessMutationMessageResponse
}

/**
 * Owner-side review routes under `/api/businesses/:businessId/reviews`.
 * Inherited by [BusinessesApi].
 */
interface BusinessReviewsApi {
    /**
     * `GET /api/businesses/:businessId/reviews` — owner reviews list (enriched
     * with reviewer + gig + any published owner response) behind the reply
     * composer. Route `backend/routes/businesses.js:3441`.
     */
    @GET("api/businesses/{businessId}/reviews")
    suspend fun reviews(
        @Path("businessId") businessId: String,
        @Query("page") page: Int = 1,
        @Query("limit") limit: Int = 20,
    ): BusinessOwnerReviewsResponse

    /**
     * `POST /api/businesses/:businessId/reviews/:reviewId/respond` — save or
     * update the owner's reply on a review. Route
     * `backend/routes/businesses.js:3552`.
     */
    @POST("api/businesses/{businessId}/reviews/{reviewId}/respond")
    suspend fun respondToReview(
        @Path("businessId") businessId: String,
        @Path("reviewId") reviewId: String,
        @Body body: BusinessReviewRespondRequest,
    )
}
