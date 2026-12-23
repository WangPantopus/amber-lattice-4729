@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchRequest
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchResponse
import app.pantopus.android.data.api.models.dispatch.CrewDayEnvelope
import app.pantopus.android.data.api.models.dispatch.CrewDayRescheduleRequest
import app.pantopus.android.data.api.models.dispatch.DispatchAccessRequest
import app.pantopus.android.data.api.models.dispatch.DispatchEnvelope
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePageDto
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePreviewRequest
import app.pantopus.android.data.api.models.dispatch.DispatchNoteRequest
import app.pantopus.android.data.api.models.dispatch.DispatchPageDto
import app.pantopus.android.data.api.models.dispatch.DispatchPayEnvelope
import app.pantopus.android.data.api.models.dispatch.DispatchRefundRequest
import app.pantopus.android.data.api.models.dispatch.DispatchStatusRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.models.dispatch.HelperPreferenceEnvelope
import app.pantopus.android.data.api.models.dispatch.HelperPreferencePatch
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteRequest
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteResponse
import app.pantopus.android.data.api.models.dispatch.RouteDispatchRequest
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * "What do you need?" (Track A, Real-World Dispatch Stage 2): `backend/routes/dispatch.js`, mounted at
 * `/api/dispatch` (spec §5; contract addendum, `ta-core` D). Every route answers 404 while the server has it off for
 * the caller. A team member acting for a business passes `business_id` (query on reads, body on writes). Reads carry
 * `Cache-Control: no-store` so the shared disk cache never keeps a private dispatch or shows an old state.
 */
interface DispatchApi {
    // ─── The requester (spec §5.1) ─────────────────────────────────

    /** `POST api/dispatch/draft`: turns words (and photos) into a draft checked before anything is sent. */
    @POST("api/dispatch/draft")
    suspend fun draft(
        @Body request: DraftDispatchRequest,
    ): DraftDispatchResponse

    /** `POST api/dispatch/{id}/route`: sends the draft to the businesses the person approved. */
    @POST("api/dispatch/{id}/route")
    suspend fun route(
        @Path("id") dispatchId: String,
        @Body request: RouteDispatchRequest,
    ): DispatchEnvelope

    /** 2B: `POST api/dispatch/{id}/route` to people (`favor`, `individual_paid`) or a Crew Day; may answer a card hold first. */
    @POST("api/dispatch/{id}/route")
    suspend fun routeWithPay(
        @Path("id") dispatchId: String,
        @Body request: RouteDispatchRequest,
    ): DispatchPayEnvelope

    /** `GET api/dispatch/mine?status=active|closed&cursor=&limit=`: the person's own, newest first; drafts never listed. */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/mine")
    suspend fun mine(
        @Query("status") status: String?,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int? = null,
    ): DispatchPageDto

    /** `GET api/dispatch/{id}`: serialized for the caller's role (D2-INV-2). */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/{id}")
    suspend fun dispatch(
        @Path("id") dispatchId: String,
        @Query("business_id") businessId: String? = null,
    ): DispatchEnvelope

    /** `POST api/dispatch/{id}/approve`: picks one quote; 409 `TERMS_CHANGED` when it changed since it was shown. */
    @POST("api/dispatch/{id}/approve")
    suspend fun approve(
        @Path("id") dispatchId: String,
        @Body request: ApproveDispatchRequest,
    ): ApproveDispatchResponse

    /** `POST api/dispatch/{id}/access`: sets or replaces the access note while scheduled. */
    @POST("api/dispatch/{id}/access")
    suspend fun access(
        @Path("id") dispatchId: String,
        @Body request: DispatchAccessRequest,
    ): DispatchEnvelope

    /** `POST api/dispatch/{id}/confirm`: "Confirm complete". The final bill stays the business's (Wave C). */
    @POST("api/dispatch/{id}/confirm")
    suspend fun confirm(
        @Path("id") dispatchId: String,
    ): DispatchEnvelope

    /** `POST api/dispatch/{id}/attention`: "Something's wrong", for the requester or the business doing it. */
    @POST("api/dispatch/{id}/attention")
    suspend fun attention(
        @Path("id") dispatchId: String,
        @Body request: DispatchNoteRequest,
    ): DispatchEnvelope

    /** `POST api/dispatch/{id}/cancel`: the requester, or the business doing it. */
    @POST("api/dispatch/{id}/cancel")
    suspend fun cancel(
        @Path("id") dispatchId: String,
        @Body request: DispatchNoteRequest,
    ): DispatchEnvelope

    // ─── 2B: the rail, Crew Days, "Ways I Can Help" ───────────────────

    /** `POST api/dispatch/{id}/pay`: the sheet for the hold this dispatch waits on from the caller, or `pay: null`. */
    @POST("api/dispatch/{id}/pay")
    suspend fun pay(
        @Path("id") dispatchId: String,
    ): DispatchPayEnvelope

    /** `POST api/dispatch/{id}/pay/confirm`: asks Stripe now and moves the dispatch on if the hold is authorized. */
    @POST("api/dispatch/{id}/pay/confirm")
    suspend fun payConfirm(
        @Path("id") dispatchId: String,
    ): DispatchEnvelope

    /** `POST api/dispatch/{id}/refund`: the one who was paid gives it all back before payout. */
    @POST("api/dispatch/{id}/refund")
    suspend fun refund(
        @Path("id") dispatchId: String,
        @Body request: DispatchRefundRequest,
    ): DispatchEnvelope

    /** `GET api/dispatch/crew-days/{groupId}?business_id=`: the crew's homes on one day. */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/crew-days/{groupId}")
    suspend fun crewDay(
        @Path("groupId") groupId: String,
        @Query("business_id") businessId: String?,
    ): CrewDayEnvelope

    /** `POST api/dispatch/crew-days/{groupId}/reschedule`: weather moves the day for every home. */
    @POST("api/dispatch/crew-days/{groupId}/reschedule")
    suspend fun rescheduleCrewDay(
        @Path("groupId") groupId: String,
        @Body request: CrewDayRescheduleRequest,
    ): CrewDayEnvelope

    /** `GET api/dispatch/helper-preferences` (Spec §5.3): the person's own, never anyone else's. */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/helper-preferences")
    suspend fun helperPreferences(): HelperPreferenceEnvelope

    /** `PUT api/dispatch/helper-preferences`: any subset; refusals name the field. */
    @PUT("api/dispatch/helper-preferences")
    suspend fun saveHelperPreferences(
        @Body patch: HelperPreferencePatch,
    ): HelperPreferenceEnvelope

    /** The same `PUT` with a raw body: `{ "quiet_hours": null }` turns quiet hours off (an explicit null). */
    @PUT("api/dispatch/helper-preferences")
    suspend fun saveHelperPreferencesRaw(
        @Body body: RequestBody,
    ): HelperPreferenceEnvelope

    // ─── A business's private invites (spec §5.2) ────────────────────

    /** `GET api/dispatch/invites/mine?business_id=`: open invites (`sent`, `quoted`); `quotes.manage` with a business. */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/invites/mine")
    suspend fun myInvites(
        @Query("business_id") businessId: String?,
        @Query("cursor") cursor: String? = null,
    ): DispatchInvitePageDto

    /** `GET api/dispatch/jobs/mine?business_id=&status=`: the jobs this business was chosen for, as the one doing them. */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/jobs/mine")
    suspend fun myJobs(
        @Query("business_id") businessId: String?,
        @Query("status") status: String?,
        @Query("cursor") cursor: String? = null,
    ): DispatchPageDto

    /** `POST api/dispatch/invites/{inviteId}/preview`: what a quote would come to, priced for the requester (2A.Q). */
    @POST("api/dispatch/invites/{inviteId}/preview")
    suspend fun previewInvite(
        @Path("inviteId") inviteId: String,
        @Body request: DispatchInvitePreviewRequest,
    ): BusinessQuotePreviewDto

    /** `POST api/dispatch/invites/{inviteId}/respond`: decline (one tap, `{ ok: true }`) or quote (`201`). */
    @POST("api/dispatch/invites/{inviteId}/respond")
    suspend fun respond(
        @Path("inviteId") inviteId: String,
        @Body request: RespondDispatchInviteRequest,
    ): RespondDispatchInviteResponse

    /** `POST api/dispatch/{id}/status`: the business doing the job is on its way, or done with proof. */
    @POST("api/dispatch/{id}/status")
    suspend fun status(
        @Path("id") dispatchId: String,
        @Body request: DispatchStatusRequest,
    ): DispatchEnvelope
}
