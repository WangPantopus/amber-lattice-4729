@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.dispatch.ApproveDispatchRequest
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchResponse
import app.pantopus.android.data.api.models.dispatch.DispatchAccessRequest
import app.pantopus.android.data.api.models.dispatch.DispatchEnvelope
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePageDto
import app.pantopus.android.data.api.models.dispatch.DispatchNoteRequest
import app.pantopus.android.data.api.models.dispatch.DispatchPageDto
import app.pantopus.android.data.api.models.dispatch.DispatchStatusRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteRequest
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteResponse
import app.pantopus.android.data.api.models.dispatch.RouteDispatchRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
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
