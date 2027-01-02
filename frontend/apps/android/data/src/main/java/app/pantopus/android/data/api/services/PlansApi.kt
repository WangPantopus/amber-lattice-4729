@file:Suppress("LongParameterList", "TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.chats.AgreedPlanBody
import app.pantopus.android.data.api.models.chats.AgreedTimeResponse
import app.pantopus.android.data.api.models.plans.AcceptRequestBody
import app.pantopus.android.data.api.models.plans.AskToJoinBody
import app.pantopus.android.data.api.models.plans.AskToJoinResponse
import app.pantopus.android.data.api.models.plans.BusinessPlansResponse
import app.pantopus.android.data.api.models.plans.CancelPlanBody
import app.pantopus.android.data.api.models.plans.CreatePlanBody
import app.pantopus.android.data.api.models.plans.FeatureFlagResponse
import app.pantopus.android.data.api.models.plans.HostAsResponse
import app.pantopus.android.data.api.models.plans.MyPlansResponse
import app.pantopus.android.data.api.models.plans.PlanAmountBody
import app.pantopus.android.data.api.models.plans.PlanBringAddBody
import app.pantopus.android.data.api.models.plans.PlanBringInput
import app.pantopus.android.data.api.models.plans.PlanBringResponse
import app.pantopus.android.data.api.models.plans.PlanCancelReply
import app.pantopus.android.data.api.models.plans.PlanCheckPayResponse
import app.pantopus.android.data.api.models.plans.PlanCheckResponse
import app.pantopus.android.data.api.models.plans.PlanChecksDto
import app.pantopus.android.data.api.models.plans.PlanDealPreviewBody
import app.pantopus.android.data.api.models.plans.PlanDealPreviewResponse
import app.pantopus.android.data.api.models.plans.PlanDealUsedResponse
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.plans.PlanFeedbackBody
import app.pantopus.android.data.api.models.plans.PlanGamesResponse
import app.pantopus.android.data.api.models.plans.PlanInviteBody
import app.pantopus.android.data.api.models.plans.PlanInviteClaimBody
import app.pantopus.android.data.api.models.plans.PlanInviteLinkBody
import app.pantopus.android.data.api.models.plans.PlanInviteLinkResponse
import app.pantopus.android.data.api.models.plans.PlanInviteListDto
import app.pantopus.android.data.api.models.plans.PlanInvitePeopleResponse
import app.pantopus.android.data.api.models.plans.PlanInvitePlanResponse
import app.pantopus.android.data.api.models.plans.PlanMyCheckResponse
import app.pantopus.android.data.api.models.plans.PlanNearbyPlacesResponse
import app.pantopus.android.data.api.models.plans.PlanNextInviteResponse
import app.pantopus.android.data.api.models.plans.PlanOccasionsResponse
import app.pantopus.android.data.api.models.plans.PlanOpenLinkBody
import app.pantopus.android.data.api.models.plans.PlanOpenLinkResponse
import app.pantopus.android.data.api.models.plans.PlanPinsResponse
import app.pantopus.android.data.api.models.plans.PlanPlaceSuggestBody
import app.pantopus.android.data.api.models.plans.PlanPlaceSuggestionsResponse
import app.pantopus.android.data.api.models.plans.PlanQuoteBody
import app.pantopus.android.data.api.models.plans.PlanQuoteDto
import app.pantopus.android.data.api.models.plans.PlanRemindResponse
import app.pantopus.android.data.api.models.plans.PlanReportBody
import app.pantopus.android.data.api.models.plans.PlanRequestsResponse
import app.pantopus.android.data.api.models.plans.PlanSendCheckBody
import app.pantopus.android.data.api.models.plans.PlanTeamsResponse
import app.pantopus.android.data.api.models.plans.PlanTipBody
import app.pantopus.android.data.api.models.plans.PlanTipConfirmDto
import app.pantopus.android.data.api.models.plans.PlansListResponse
import app.pantopus.android.data.api.models.plans.PublicPlanDto
import app.pantopus.android.data.api.models.plans.StillComingBody
import app.pantopus.android.data.api.models.plans.UpdatePlanBody
import app.pantopus.android.data.plans.PlanTellDto
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Nearby Plans: every `/api/plans` route of the build brief (section 5), the Plans layer of
 * `GET /api/posts/map`, and the flag read. Every Plans route answers 404 while the `plans` flag is off for the
 * viewer, so the app checks [flag] first and treats a 404 as "not available", never as an error.
 * Routes: `backend/routes/plans.js` (P1). Every request here also carries `biz=1` and `more=1` (`PlansBizInterceptor`).
 */
interface PlansApi {
    /** `GET /api/plans/:id/tell`: the message to the plan's group, and who finds it; it sends nothing (`plan_messages`). */
    @GET("api/plans/{id}/tell")
    suspend fun tell(
        @Path("id") id: String,
        /** `weather` or `table`. */
        @Query("about") about: String,
        /** With `table`: which one fell through. */
        @Query("request_id") requestId: String? = null,
        /** "You told them at 10:38 PM" is said by the host's own clock. */
        @Query("device_time_zone") zone: String? = null,
    ): PlanTellDto

    /** `GET /api/feature-flags/:flagName` (`backend/routes/featureFlags.js:30`): `plans` or `plans_playdates`. */
    @GET("api/feature-flags/{flagName}")
    suspend fun flag(
        @Path("flagName") flagName: String,
    ): FeatureFlagResponse

    /**
     * `GET /api/posts/map?layers=plans`: pins for one viewport. `window` is `now`, `today`, `week` or `weekend`.
     * `latitude`/`longitude` is where the person browses from: each pin's distance band is measured from it.
     */
    @GET("api/posts/map")
    suspend fun pins(
        @Query("south") south: Double,
        @Query("west") west: Double,
        @Query("north") north: Double,
        @Query("east") east: Double,
        @Query("kinds") kinds: String?,
        @Query("window") window: String,
        @Header("If-None-Match") etag: String?,
        @Query("latitude") latitude: Double? = null,
        @Query("longitude") longitude: Double? = null,
        @Query("gps_latitude") gpsLatitude: Double? = null,
        @Query("gps_longitude") gpsLongitude: Double? = null,
        @Query("gps_timestamp") gpsTimestamp: String? = null,
        @Query("layers") layers: String = "plans",
    ): Response<PlanPinsResponse>

    /**
     * `GET /api/plans`: the list under the map, soonest first. The `gps_*` fix (under 5 minutes old) counts as a
     * location for `can_ask`; homes and saved places always count.
     */
    @GET("api/plans")
    suspend fun list(
        @Query("latitude") latitude: Double?,
        @Query("longitude") longitude: Double?,
        @Query("window") window: String,
        @Query("kinds") kinds: String?,
        @Query("cursor") cursor: String?,
        @Header("If-None-Match") etag: String?,
        @Query("gps_latitude") gpsLatitude: Double? = null,
        @Query("gps_longitude") gpsLongitude: Double? = null,
        @Query("gps_timestamp") gpsTimestamp: String? = null,
    ): Response<PlansListResponse>

    /** `GET /api/plans/mine`: hosting, going, asked and waitlisted. */
    @GET("api/plans/mine")
    suspend fun mine(
        @Header("If-None-Match") etag: String?,
    ): Response<MyPlansResponse>

    /**
     * `GET /api/plans/:id`: the detail for the host and people in, the card for everyone else, 404 otherwise. A
     * playdate the viewer may not see yet answers 404 `{ error: "needs_verified_address", plan: { kind, city } }`
     * (J9), so this returns the raw response.
     */
    @GET("api/plans/{id}")
    suspend fun plan(
        @Path("id") id: String,
        @Query("latitude") latitude: Double? = null,
        @Query("longitude") longitude: Double? = null,
        @Query("gps_latitude") gpsLatitude: Double? = null,
        @Query("gps_longitude") gpsLongitude: Double? = null,
        @Query("gps_timestamp") gpsTimestamp: String? = null,
    ): Response<PlanDto>

    /**
     * `GET /api/plans/host-as`: the businesses this person may post a plan for, with their locations, kinds, labels and
     * limits (Plans with businesses). `{ businesses: [] }` for nearly everyone. Route `backend/routes/plans.js:138`.
     */
    @GET("api/plans/host-as")
    suspend fun hostAs(): HostAsResponse

    /** "Make it a plan": what the form starts with. Route `backend/routes/chatItems.js` `GET /agreed/:messageId`. */
    @GET("api/chat/items/agreed/{messageId}")
    suspend fun agreedTime(
        @Path("messageId") messageId: String,
    ): AgreedTimeResponse

    /** The plan its host made of it: the card in the chat opens it from then on. */
    @POST("api/chat/items/agreed/{messageId}/plan")
    suspend fun agreedPlanMade(
        @Path("messageId") messageId: String,
        @Body body: AgreedPlanBody,
    ): AgreedTimeResponse

    /**
     * `GET /api/businesses/:id/plans` (Plans with businesses, B6): the business's upcoming plans for its page. Empty
     * for anyone its plans don't exist for; 404 while Plans is off. Route `backend/routes/businesses.js:4650`.
     */
    @GET("api/businesses/{id}/plans")
    suspend fun businessPlans(
        @Path("id") businessUserId: String,
    ): BusinessPlansResponse

    /** `POST /api/plans` (201 with the detail). */
    @POST("api/plans")
    suspend fun create(
        @Body body: CreatePlanBody,
    ): PlanDto

    /** `PATCH /api/plans/:id`: host edits; moving the time over 30 minutes or the place asks "Still coming?". */
    @PATCH("api/plans/{id}")
    suspend fun update(
        @Path("id") id: String,
        @Body body: UpdatePlanBody,
    ): PlanDto

    /** `POST /api/plans/:id/cancel`. */
    @POST("api/plans/{id}/cancel")
    suspend fun cancel(
        @Path("id") id: String,
        @Body body: CancelPlanBody,
    ): PlanCancelReply

    /**
     * `POST /api/plans/:id/cancel` with `repeat: "keep"` (Plans step 2): cancels this date of a repeating plan only and
     * posts the next one now; the answer carries `next_plan_id`. Route `backend/routes/plans.js:299`.
     */
    @POST("api/plans/{id}/cancel")
    suspend fun cancelThisDate(
        @Path("id") id: String,
        @Body body: CancelPlanBody,
    ): PlanCancelReply

    /**
     * `PATCH /api/plans/:id` with a raw body carrying `"repeat": null` (Plans step 2), with any other changed fields:
     * stops the series; this date stays and none follows. Raw, because [UpdatePlanBody] leaves nulls out.
     */
    @PATCH("api/plans/{id}")
    suspend fun stopRepeating(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): PlanDto

    /**
     * `PATCH /api/plans/:id` with a raw body (business track B1): `"deal": null` takes a business's deal off at any time,
     * which [UpdatePlanBody] can't say (nulls are left out).
     */
    @PATCH("api/plans/{id}")
    suspend fun updateRaw(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): PlanDto

    /** `POST /api/plans/deal-preview` (business track B1, staff with plans.manage): the server's words; nothing is saved. */
    @POST("api/plans/deal-preview")
    suspend fun dealPreview(
        @Body body: PlanDealPreviewBody,
    ): PlanDealPreviewResponse

    /** `POST /api/plans/:id/requests/:requestId/deal-used` (business track B1, staff): "Mark used"; no undo. */
    @POST("api/plans/{id}/requests/{requestId}/deal-used")
    suspend fun markDealUsed(
        @Path("id") id: String,
        @Path("requestId") requestId: String,
    ): PlanDealUsedResponse

    /** `POST /api/plans/:id/requests/quote` (business track B2): P1's amounts for a party; no side effect. */
    @POST("api/plans/{id}/requests/quote")
    suspend fun quote(
        @Path("id") id: String,
        @Body body: PlanQuoteBody,
    ): PlanQuoteDto

    /** `POST /api/plans/:id/requests/mine/confirm` (business track B2): the payment sheet closed; in once it went through. */
    @POST("api/plans/{id}/requests/mine/confirm")
    suspend fun confirmMine(
        @Path("id") id: String,
    ): PlanDto

    /** `GET /api/plans/:id/checks/mine` (business track B5): the guest's open check, or the last paid one. */
    @GET("api/plans/{id}/checks/mine")
    suspend fun myCheck(
        @Path("id") id: String,
    ): PlanMyCheckResponse

    /** `POST /api/plans/:id/checks/mine` (B5): a guest starts their own check (no deal on the bill). */
    @POST("api/plans/{id}/checks/mine")
    suspend fun startCheck(
        @Path("id") id: String,
        @Body body: PlanAmountBody,
    ): PlanCheckResponse

    /** `POST /api/plans/:id/checks/:checkId/quote` (B5): the check's lines with a tip; no side effect. */
    @POST("api/plans/{id}/checks/{checkId}/quote")
    suspend fun quoteCheck(
        @Path("id") id: String,
        @Path("checkId") checkId: String,
        @Body body: PlanTipBody,
    ): PlanCheckResponse

    /** `POST /api/plans/:id/checks/:checkId/pay` (B5): the payment for the shipped sheet, and the check as it will be paid. */
    @POST("api/plans/{id}/checks/{checkId}/pay")
    suspend fun payCheck(
        @Path("id") id: String,
        @Path("checkId") checkId: String,
        @Body body: PlanTipBody,
    ): PlanCheckPayResponse

    /** `POST /api/plans/:id/checks/:checkId/confirm` (B5): the sheet closed; the check once paid. */
    @POST("api/plans/{id}/checks/{checkId}/confirm")
    suspend fun confirmCheck(
        @Path("id") id: String,
        @Path("checkId") checkId: String,
    ): PlanCheckResponse

    /** `GET /api/plans/:id/checks` (B5, staff with plans.manage): the guest list with money (C3). */
    @GET("api/plans/{id}/checks")
    suspend fun checks(
        @Path("id") id: String,
    ): PlanChecksDto

    /** `POST /api/plans/:id/checks` (B5, staff): send a guest a check. */
    @POST("api/plans/{id}/checks")
    suspend fun sendCheck(
        @Path("id") id: String,
        @Body body: PlanSendCheckBody,
    ): PlanCheckResponse

    /** `POST /api/plans/:id/checks/:checkId/refund` (B5, staff): all (`{}`) or `{ amount_cents, already_refunded_cents }`; C3's list. */
    @POST("api/plans/{id}/checks/{checkId}/refund")
    suspend fun refundCheck(
        @Path("id") id: String,
        @Path("checkId") checkId: String,
        @Body body: RequestBody,
    ): PlanChecksDto

    /** `POST /api/plans/:id/tip` (B6): a tip after a paid plan; answers the payment for the shipped sheet. */
    @POST("api/plans/{id}/tip")
    suspend fun tipLater(
        @Path("id") id: String,
        @Body body: PlanAmountBody,
    ): PlanCheckPayResponse

    /** `POST /api/plans/:id/tip/confirm` (B6): "You tipped $5.00" once it went through. */
    @POST("api/plans/{id}/tip/confirm")
    suspend fun confirmTip(
        @Path("id") id: String,
    ): PlanTipConfirmDto

    /** `POST /api/plans/:id/requests`: ask to join (idempotent per person). */
    @POST("api/plans/{id}/requests")
    suspend fun ask(
        @Path("id") id: String,
        @Body body: AskToJoinBody,
    ): AskToJoinResponse

    /** `DELETE /api/plans/:id/requests/mine`: withdraw a request or leave the plan. */
    @DELETE("api/plans/{id}/requests/mine")
    suspend fun withdraw(
        @Path("id") id: String,
    ): Unit

    /** `GET /api/plans/:id/requests` (host only). */
    @GET("api/plans/{id}/requests")
    suspend fun requests(
        @Path("id") id: String,
    ): PlanRequestsResponse

    /** `POST /api/plans/:id/requests/:requestId/accept`: 409 `full` when no spot is left. */
    @POST("api/plans/{id}/requests/{requestId}/accept")
    suspend fun accept(
        @Path("id") id: String,
        @Path("requestId") requestId: String,
        @Body body: AcceptRequestBody,
    ): Unit

    /** `POST /api/plans/:id/requests/:requestId/decline`. */
    @POST("api/plans/{id}/requests/{requestId}/decline")
    suspend fun decline(
        @Path("id") id: String,
        @Path("requestId") requestId: String,
    ): Unit

    /** `POST /api/plans/:id/requests/:requestId/remove`: take an accepted guest out. */
    @POST("api/plans/{id}/requests/{requestId}/remove")
    suspend fun remove(
        @Path("id") id: String,
        @Path("requestId") requestId: String,
    ): Unit

    /** `POST /api/plans/:id/on-my-way`: a system line in the chat, no push. */
    @POST("api/plans/{id}/on-my-way")
    suspend fun onMyWay(
        @Path("id") id: String,
    ): Unit

    /** `POST /api/plans/:id/still-coming`: the answer to "Still coming?". */
    @POST("api/plans/{id}/still-coming")
    suspend fun stillComing(
        @Path("id") id: String,
        @Body body: StillComingBody,
    ): Unit

    /** `POST /api/plans/:id/report`: "Report this plan" (J1, J2); the generic post report can't see plan posts. */
    @POST("api/plans/{id}/report")
    suspend fun report(
        @Path("id") id: String,
        @Body body: PlanReportBody,
    ): Unit

    /** `POST /api/plans/:id/feedback`: "How was it" (A5). */
    @POST("api/plans/{id}/feedback")
    suspend fun feedback(
        @Path("id") id: String,
        @Body body: PlanFeedbackBody,
    ): Unit

    // ---- Invitations (backend/routes/plans.js, services/plans/planInvites.js) ----

    /** `GET /api/plans/:id/invites` (host): the invitations sent and where each stands. Route `backend/routes/plans.js`. */
    @GET("api/plans/{id}/invites")
    suspend fun invites(
        @Path("id") id: String,
    ): PlanInviteListDto

    /** `GET /api/plans/:id/invites/people?q=` (host): connections and people who came to their plans. */
    @GET("api/plans/{id}/invites/people")
    suspend fun invitePeople(
        @Path("id") id: String,
        @Query("q") query: String? = null,
    ): PlanInvitePeopleResponse

    /**
     * `GET /api/plans/invites/people?q=`: the people this person can invite before the plan exists (a private plan's
     * preview, Plans step 1), in the same order as the plan's own list, without `state`.
     */
    @GET("api/plans/invites/people")
    suspend fun invitePeopleBefore(
        @Query("q") query: String? = null,
    ): PlanInvitePeopleResponse

    /**
     * `POST /api/plans/:id/invites` (host): people on Pantopus and addresses. 409 `confirm_shares_address` the first
     * time at a home; 429 `too_many_invites`; 422 `invalid_email`.
     */
    @POST("api/plans/{id}/invites")
    suspend fun invite(
        @Path("id") id: String,
        @Body body: PlanInviteBody,
    ): PlanInviteListDto

    /**
     * `POST /api/plans/:id/invites/link` (host): a one-person link to text. On a private plan whose host lets guests
     * bring a friend, a guest who is in makes their one link here too (409 `friend_invite_used` after that).
     */
    @POST("api/plans/{id}/invites/link")
    suspend fun inviteLink(
        @Path("id") id: String,
        @Body body: PlanInviteLinkBody,
    ): PlanInviteLinkResponse

    /** `DELETE /api/plans/:id/invites/:inviteId` (host): take back an invitation nobody said yes to. */
    @DELETE("api/plans/{id}/invites/{inviteId}")
    suspend fun cancelInvite(
        @Path("id") id: String,
        @Path("inviteId") inviteId: String,
    ): PlanInviteListDto

    /** `POST /api/plans/:id/invites/claim`: the person opened an email or text invitation (409 `invite_used`). */
    @POST("api/plans/{id}/invites/claim")
    suspend fun claimInvite(
        @Path("id") id: String,
        @Body body: PlanInviteClaimBody,
    ): PlanInvitePlanResponse

    /** `POST /api/plans/:id/invites/decline`: "Can't make it". Saying "I'm in" is the ordinary ask. */
    @POST("api/plans/{id}/invites/decline")
    suspend fun declineInvite(
        @Path("id") id: String,
    ): PlanInvitePlanResponse

    // ---- Plans for the holidays, H1 (contract 6.4; backend/routes/plans.js, services/plans/planGuests.js) ----

    /**
     * `POST /api/plans/:id/invites/open-link` (host): makes or returns the plan's one link for everyone, or changes "I
     * say yes first". At a home the first time answers 409 `confirm_shares_address`.
     */
    @POST("api/plans/{id}/invites/open-link")
    suspend fun openLink(
        @Path("id") id: String,
        @Body body: PlanOpenLinkBody,
    ): PlanOpenLinkResponse

    /** `DELETE /api/plans/:id/invites/open-link` (host): turns the link off; people who already answered stay. */
    @DELETE("api/plans/{id}/invites/open-link")
    suspend fun closeOpenLink(
        @Path("id") id: String,
    ): Unit

    /** `POST /api/plans/:id/invites/:inviteId/ok` (host): lets a guest who waits in; their email goes. */
    @POST("api/plans/{id}/invites/{inviteId}/ok")
    suspend fun letIn(
        @Path("id") id: String,
        @Path("inviteId") inviteId: String,
    ): PlanInviteListDto

    /** `POST /api/plans/:id/invites/remind` (host): reminds everyone who hasn't answered, once a day. */
    @POST("api/plans/{id}/invites/remind")
    suspend fun remind(
        @Path("id") id: String,
    ): PlanRemindResponse

    /** `POST /api/plans/:id/invites/maybe`: an invited account says Maybe; the ask or "Can't make it" replaces it later. */
    @POST("api/plans/{id}/invites/maybe")
    suspend fun maybeInvite(
        @Path("id") id: String,
    ): PlanInvitePlanResponse

    /** `GET /api/plans/occasions` (Plans for the holidays, H3): the occasions in season, for the kind picker's strip. */
    @GET("api/plans/occasions")
    suspend fun occasions(): PlanOccasionsResponse

    // ---- Plans for the holidays, H2: the bring list (contract 7; backend/services/plans/planBring.js) ----

    /** `PUT /api/plans/:id/bring` (host): every item (kept ones by id) and whether guests can add; `409 bring_changed`. */
    @PUT("api/plans/{id}/bring")
    suspend fun putBring(
        @Path("id") id: String,
        @Body body: PlanBringInput,
    ): PlanBringResponse

    /** `POST /api/plans/:id/bring/:itemId/claim`: "I'll bring it"; `409 taken` when someone got to it first. */
    @POST("api/plans/{id}/bring/{itemId}/claim")
    suspend fun claimBring(
        @Path("id") id: String,
        @Path("itemId") itemId: String,
    ): PlanBringResponse

    /** `DELETE /api/plans/:id/bring/:itemId/claim`: "Give back". */
    @DELETE("api/plans/{id}/bring/{itemId}/claim")
    suspend fun giveBackBring(
        @Path("id") id: String,
        @Path("itemId") itemId: String,
    ): PlanBringResponse

    /** `POST /api/plans/:id/bring/items`: "Bring something else", claimed by the person adding it. */
    @POST("api/plans/{id}/bring/items")
    suspend fun addBring(
        @Path("id") id: String,
        @Body body: PlanBringAddBody,
    ): PlanBringResponse

    /** `GET /api/plans/invites/next`: right after signing in, the newest invitation not opened yet. */
    @GET("api/plans/invites/next")
    suspend fun nextInvite(): PlanNextInviteResponse

    /** `GET /api/public/plans/:id`: the signed-out card (a playdate says only its kind and city). */
    @GET("api/public/plans/{id}")
    suspend fun publicPlan(
        @Path("id") id: String,
    ): PublicPlanDto

    /** `GET /api/plans/games`: upcoming games for the next 14 days. */
    @GET("api/plans/games")
    suspend fun games(
        @Query("latitude") latitude: Double? = null,
        @Query("longitude") longitude: Double? = null,
        @Query("gps_latitude") gpsLatitude: Double? = null,
        @Query("gps_longitude") gpsLongitude: Double? = null,
        @Query("gps_timestamp") gpsTimestamp: String? = null,
        @Query("v") version: Int = 2,
        @Query("for") purpose: String = "sheet",
    ): PlanGamesResponse

    @GET("api/plans/teams")
    suspend fun teams(
        @Query("q") query: String = "",
        @Query("latitude") latitude: Double? = null,
        @Query("longitude") longitude: Double? = null,
    ): PlanTeamsResponse

    /**
     * `GET /api/plans/places/nearby`: public places for H6, nearest first, or with the plan's [kind] (and a pickup
     * game's [sport]) the ones that suit it first, each saying whether it's open between [startsAt] and [endsAt]. A
     * first ask for an area may answer 202 `{ loading: true }` with no places while the source is slow: ask again in a
     * few seconds. [wait] `"0"` only starts gathering a new area (the host flow opening) and answers at once.
     * Route `backend/routes/plans.js`.
     */
    @Suppress("LongParameterList")
    @GET("api/plans/places/nearby")
    suspend fun nearbyPlaces(
        @Query("latitude") latitude: Double,
        @Query("longitude") longitude: Double,
        @Query("q") query: String? = null,
        @Query("kind") kind: String? = null,
        @Query("sport") sport: String? = null,
        @Query("starts_at") startsAt: String? = null,
        @Query("ends_at") endsAt: String? = null,
        @Query("wait") wait: String? = null,
    ): PlanNearbyPlacesResponse

    /**
     * `POST /api/plans/places/suggest`: H6's "Suggest places", up to three public places from the same list that suit
     * the draft, each with `why`; 202 `{ loading: true }` while the area's places are still loading. Route
     * `backend/routes/plans.js`.
     */
    @POST("api/plans/places/suggest")
    suspend fun suggestPlaces(
        @Body body: PlanPlaceSuggestBody,
    ): PlanPlaceSuggestionsResponse
}
