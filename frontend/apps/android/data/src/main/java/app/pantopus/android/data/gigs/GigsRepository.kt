package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.deals.AcceptBidBody
import app.pantopus.android.data.api.models.deals.AcceptCounterBody
import app.pantopus.android.data.api.models.deals.ExpectedBidDto
import app.pantopus.android.data.api.models.gigs.AnswerGigQuestionBody
import app.pantopus.android.data.api.models.gigs.AskGigQuestionBody
import app.pantopus.android.data.api.models.gigs.BoostGigResponse
import app.pantopus.android.data.api.models.gigs.CancelGigBody
import app.pantopus.android.data.api.models.gigs.CancellationPreviewResponse
import app.pantopus.android.data.api.models.gigs.CompleteGigResponse
import app.pantopus.android.data.api.models.gigs.ConfirmCompletionBody
import app.pantopus.android.data.api.models.gigs.CounterBidBody
import app.pantopus.android.data.api.models.gigs.CreateChangeOrderBody
import app.pantopus.android.data.api.models.gigs.CreateGigBody
import app.pantopus.android.data.api.models.gigs.CreateGigResponse
import app.pantopus.android.data.api.models.gigs.DismissGigBody
import app.pantopus.android.data.api.models.gigs.GigActionSuccessResponse
import app.pantopus.android.data.api.models.gigs.GigBidAcceptResponse
import app.pantopus.android.data.api.models.gigs.GigBidMutationResponse
import app.pantopus.android.data.api.models.gigs.GigBidsResponse
import app.pantopus.android.data.api.models.gigs.GigChangeOrderMutationResponse
import app.pantopus.android.data.api.models.gigs.GigChangeOrdersResponse
import app.pantopus.android.data.api.models.gigs.GigChatRoomResponse
import app.pantopus.android.data.api.models.gigs.GigDetailResponse
import app.pantopus.android.data.api.models.gigs.GigInstantAcceptResponse
import app.pantopus.android.data.api.models.gigs.GigPaymentResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionMutationResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionsResponse
import app.pantopus.android.data.api.models.gigs.GigSaveResponse
import app.pantopus.android.data.api.models.gigs.GigTemplatesResponse
import app.pantopus.android.data.api.models.gigs.GigsBrowseResponse
import app.pantopus.android.data.api.models.gigs.GigsInBoundsResponse
import app.pantopus.android.data.api.models.gigs.GigsListResponse
import app.pantopus.android.data.api.models.gigs.HiddenCategoryBody
import app.pantopus.android.data.api.models.gigs.MagicDraftRequest
import app.pantopus.android.data.api.models.gigs.MagicDraftResponse
import app.pantopus.android.data.api.models.gigs.MagicPostBody
import app.pantopus.android.data.api.models.gigs.MagicPostResponse
import app.pantopus.android.data.api.models.gigs.MagicUndoResponse
import app.pantopus.android.data.api.models.gigs.MarkCompletedBody
import app.pantopus.android.data.api.models.gigs.MarkCompletedResponse
import app.pantopus.android.data.api.models.gigs.MyGigsResponse
import app.pantopus.android.data.api.models.gigs.NoShowCheckResponse
import app.pantopus.android.data.api.models.gigs.PlaceBidBody
import app.pantopus.android.data.api.models.gigs.PlaceBidResponse
import app.pantopus.android.data.api.models.gigs.PriceBenchmarkResponse
import app.pantopus.android.data.api.models.gigs.RejectChangeOrderBody
import app.pantopus.android.data.api.models.gigs.ReportGigBody
import app.pantopus.android.data.api.models.gigs.ReportGigResponse
import app.pantopus.android.data.api.models.gigs.ReportNoShowBody
import app.pantopus.android.data.api.models.gigs.ReportNoShowResponse
import app.pantopus.android.data.api.models.gigs.StartGigBody
import app.pantopus.android.data.api.models.gigs.WorkerAckAssignment
import app.pantopus.android.data.api.models.gigs.WorkerAckBody
import app.pantopus.android.data.api.models.gigs.WorkerAckResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GigsApi
import com.squareup.moshi.Moshi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.HttpException
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps the `/api/gigs` endpoints in the [NetworkResult] taxonomy. */
@Suppress("TooManyFunctions")
@Singleton
class GigsRepository
    @Inject
    constructor(
        private val api: GigsApi,
        private val adultAsk: GigAdultAsk,
    ) {
        @Suppress("LongParameterList")
        suspend fun list(
            category: String? = null,
            sort: String? = null,
            latitude: Double? = null,
            longitude: Double? = null,
            radiusMiles: Double? = null,
            limit: Int = 20,
            offset: Int = 0,
            search: String? = null,
            minPrice: Double? = null,
            maxPrice: Double? = null,
            scheduleType: String? = null,
            payType: String? = null,
            // RN feed chips: distance (+ includeRemote=false), deadline
            // window, and task archetype (`app/(tabs)/gigs.tsx:87`).
            includeRemote: Boolean? = null,
            deadline: String? = null,
            maxDistanceMeters: Int? = null,
            taskArchetype: String? = null,
        ): NetworkResult<GigsListResponse> =
            safeApiCall {
                api.list(
                    category = category,
                    sort = sort,
                    latitude = latitude,
                    longitude = longitude,
                    radiusMiles = radiusMiles,
                    includeRemote = includeRemote,
                    minPrice = minPrice,
                    maxPrice = maxPrice,
                    scheduleType = scheduleType,
                    payType = payType,
                    deadline = deadline,
                    maxDistanceMeters = maxDistanceMeters,
                    taskArchetype = taskArchetype,
                    search = search,
                    limit = limit,
                    offset = offset,
                )
            }

        /**
         * `GET /api/gigs?user_id=…&limit=…` — the gigs one user posted,
         * for the public-profile Gigs tab. Route
         * `backend/routes/gigs.js:2089`; `user_id` both scopes the feed
         * (`:2473`) and suppresses the "exclude my own gigs" branch
         * (`:2125`). Mirrors iOS `ProfileTabsEndpoints.userGigs`.
         */
        suspend fun userGigs(
            userId: String,
            limit: Int = 20,
        ): NetworkResult<GigsListResponse> = safeApiCall { api.list(userId = userId, limit = limit) }

        /** `GET /api/gigs/browse` — pre-sectioned browse feed. `radiusMeters` null ⇒ server default (~100 mi). */
        suspend fun browse(
            lat: Double,
            lng: Double,
            radiusMeters: Int? = null,
        ): NetworkResult<GigsBrowseResponse> = safeApiCall { api.browse(lat, lng, radiusMeters) }

        /** `GET /api/gigs/price-benchmark` — the typical price for this kind of job ([category]: the backend's name) and length. */
        suspend fun priceBenchmark(
            category: String,
            lat: Double? = null,
            lng: Double? = null,
            durationHours: Double? = null,
        ): NetworkResult<PriceBenchmarkResponse> = safeApiCall { api.priceBenchmark(category, lat, lng, durationHours) }

        /** `POST /api/gigs/:gigId/dismiss` — "Not interested". */
        suspend fun dismissGig(
            gigId: String,
            reason: String? = null,
        ): NetworkResult<GigActionSuccessResponse> = safeApiCall { api.dismissGig(gigId, DismissGigBody(reason = reason)) }

        /** `DELETE /api/gigs/:gigId/dismiss` — undo a dismissal. */
        suspend fun undoDismissGig(gigId: String): NetworkResult<GigActionSuccessResponse> = safeApiCall { api.undoDismissGig(gigId) }

        /** `POST /api/gigs/hidden-categories` — hide every gig of a category. */
        suspend fun hideCategory(category: String): NetworkResult<GigActionSuccessResponse> =
            safeApiCall { api.hideCategory(HiddenCategoryBody(category = category)) }

        /** `DELETE /api/gigs/hidden-categories/:category` — unhide. */
        suspend fun unhideCategory(category: String): NetworkResult<GigActionSuccessResponse> = safeApiCall { api.unhideCategory(category) }

        /** `POST /api/gigs/magic-draft` — NLP-parse the describe text. */
        suspend fun magicDraft(body: MagicDraftRequest): NetworkResult<MagicDraftResponse> = safeApiCall { api.magicDraft(body) }

        /** `POST /api/gigs/magic-post` — A12.8 wizard submission with an undo window. */
        suspend fun magicPost(body: MagicPostBody): NetworkResult<MagicPostResponse> =
            adultAsk.asking { safeApiCall { api.magicPost(body) } }

        /** Asked right after an answer that never came; [reply] is what was known of the form until now. */
        suspend fun askPosted(
            requestId: String,
            reply: GigFormReply?,
        ): GigPostedCheck = GigPostedCheck.of(safeApiCall { api.posted(requestId) }, reply)

        /** `POST /api/gigs/:gigId/undo` — undo a just-posted gig within its window. */
        suspend fun undoMagicPost(gigId: String): NetworkResult<MagicUndoResponse> = safeApiCall { api.undoMagicPost(gigId) }

        /** `GET /api/gigs/templates/library` — smart-template chips (silent failure at call sites). */
        suspend fun templatesLibrary(): NetworkResult<GigTemplatesResponse> = safeApiCall { api.templatesLibrary() }

        suspend fun nearby(
            latitude: Double,
            longitude: Double,
            radiusMeters: Int = 5_000,
            limit: Int = 20,
        ): NetworkResult<GigsListResponse> = safeApiCall { api.nearby(latitude, longitude, radiusMeters, limit = limit) }

        suspend fun inBounds(
            minLat: Double,
            minLon: Double,
            maxLat: Double,
            maxLon: Double,
            category: String? = null,
            includeRemote: Boolean? = null,
        ): NetworkResult<GigsInBoundsResponse> =
            safeApiCall {
                api.inBounds(minLat, minLon, maxLat, maxLon, category = category, includeRemote = includeRemote)
            }

        suspend fun save(id: String): NetworkResult<GigSaveResponse> = safeApiCall { api.save(id) }

        suspend fun unsave(id: String): NetworkResult<GigSaveResponse> = safeApiCall { api.unsave(id) }

        suspend fun detail(id: String): NetworkResult<GigDetailResponse> = safeApiCall { api.detail(id) }

        suspend fun bids(gigId: String): NetworkResult<GigBidsResponse> = safeApiCall { api.bids(gigId) }

        suspend fun chatRoom(gigId: String): NetworkResult<GigChatRoomResponse> = safeApiCall { api.chatRoom(gigId) }

        suspend fun questions(gigId: String): NetworkResult<GigQuestionsResponse> = safeApiCall { api.questions(gigId) }

        suspend fun askQuestion(
            gigId: String,
            question: String,
        ): NetworkResult<GigQuestionMutationResponse> = safeApiCall { api.askQuestion(gigId, AskGigQuestionBody(question = question)) }

        suspend fun answerQuestion(
            gigId: String,
            questionId: String,
            answer: String,
        ): NetworkResult<GigQuestionMutationResponse> =
            safeApiCall {
                api.answerQuestion(gigId, questionId, AnswerGigQuestionBody(answer = answer))
            }

        suspend fun placeBid(
            gigId: String,
            body: PlaceBidBody,
        ): NetworkResult<PlaceBidResponse> = adultAsk.asking { safeApiCall { api.placeBid(gigId, body) } }

        suspend fun acceptBid(
            gigId: String,
            bidId: String,
            /** The bid as it was on the screen (Compare bids): one that moved since is refused and nothing begins. */
            expected: ExpectedBidDto? = null,
        ): NetworkResult<GigBidAcceptResponse> = safeApiCall { api.acceptBid(gigId, bidId, AcceptBidBody(expected)) }

        /** `POST /api/gigs/:gigId/bids/:bidId/reject` — poster rejects a bid. */
        suspend fun rejectBid(
            gigId: String,
            bidId: String,
        ): NetworkResult<GigBidMutationResponse> = safeApiCall { api.rejectBid(gigId, bidId) }

        /** `POST /api/gigs/:gigId/bids/:bidId/counter` — poster counters a pending bid. */
        suspend fun counterBid(
            gigId: String,
            bidId: String,
            amount: Double,
            message: String? = null,
            /** More of what the job includes, by its keys. */
            include: List<String>? = null,
        ): NetworkResult<GigBidMutationResponse> =
            safeApiCall { api.counterBid(gigId, bidId, CounterBidBody(amount = amount, message = message, include = include)) }

        /** The poster has read the card of a booking that Pantopus made. Once for each booking; twice changes nothing. */
        suspend fun bookingSeen(gigId: String): NetworkResult<Unit> =
            safeApiCall {
                // It answers without a body.
                val answer = api.bookingSeen(gigId)
                if (!answer.isSuccessful) throw HttpException(answer)
            }

        /** `POST .../counter/accept` — bidder takes the poster's counter amount. */
        suspend fun acceptCounterOffer(
            gigId: String,
            bidId: String,
            /** What the counter also asks for, as it was shown. */
            include: List<String>? = null,
            readKey: String? = null,
        ): NetworkResult<GigBidMutationResponse> = safeApiCall { api.acceptCounterOffer(gigId, bidId, AcceptCounterBody(include, readKey)) }

        /** `POST .../counter/decline` — bidder declines; original bid stands. */
        suspend fun declineCounterOffer(
            gigId: String,
            bidId: String,
        ): NetworkResult<GigBidMutationResponse> = safeApiCall { api.declineCounterOffer(gigId, bidId) }

        /** `POST /api/gigs/:gigId/instant-accept` — claim an instant-accept task. */
        suspend fun instantAccept(gigId: String): NetworkResult<GigInstantAcceptResponse> =
            adultAsk.asking { safeApiCall { api.instantAccept(gigId) } }

        /** `POST /api/gigs/:gigId/worker-ack` — assigned worker's "I'm on it". */
        suspend fun workerAck(
            gigId: String,
            expectedAssignment: WorkerAckAssignment,
            status: String = "starting_now",
            etaMinutes: Int? = null,
            note: String? = null,
        ): NetworkResult<WorkerAckResponse> =
            safeApiCall {
                api.workerAck(gigId, WorkerAckBody(status, expectedAssignment, etaMinutes, note))
            }

        /** `POST /api/gigs/:gigId/start` — worker moves `assigned → in_progress` under the displayed terms. */
        suspend fun startGig(
            gigId: String,
            displayed: StartGigBody,
        ): NetworkResult<GigDetailResponse> = safeApiCall { api.startGig(gigId, displayed) }

        /** `GET /api/gigs/:gigId/no-show-check` — gate for the no-show affordance. */
        suspend fun noShowCheck(gigId: String): NetworkResult<NoShowCheckResponse> = safeApiCall { api.noShowCheck(gigId) }

        /** `POST /api/gigs/:gigId/report-no-show` — cancel with a no-show incident. */
        suspend fun reportNoShow(
            gigId: String,
            description: String? = null,
        ): NetworkResult<ReportNoShowResponse> = safeApiCall { api.reportNoShow(gigId, ReportNoShowBody(description = description)) }

        /** `POST /api/gigs/:gigId/report` — flag a gig for moderation. */
        suspend fun reportGig(
            gigId: String,
            reason: String,
            details: String? = null,
        ): NetworkResult<ReportGigResponse> = safeApiCall { api.reportGig(gigId, ReportGigBody(reason = reason, details = details)) }

        /** `GET /api/gigs/:gigId/cancellation-preview` — zone + fee preview. */
        suspend fun cancellationPreview(gigId: String): NetworkResult<CancellationPreviewResponse> =
            safeApiCall { api.cancellationPreview(gigId) }

        /** `GET /api/gigs/:gigId/payment` — payment card for poster/worker. */
        suspend fun gigPayment(gigId: String): NetworkResult<GigPaymentResponse> = safeApiCall { api.gigPayment(gigId) }

        suspend fun assignedAuthorizationStatus(
            gigId: String,
            /** The renewal this screen has started; null asks about the hold itself. */
            renewal: String? = null,
        ): NetworkResult<app.pantopus.android.data.api.models.gigs.GigAssignedAuthorizationDto> =
            safeApiCall {
                if (renewal == null) {
                    api.assignedAuthorizationStatus(gigId)
                } else {
                    api.renewalStatus(gigId, app.pantopus.android.data.api.models.gigs.GigRenewalStatusBody(renewal))
                }
            }

        suspend fun continueAssignedAuthorization(
            gigId: String,
            body: app.pantopus.android.data.api.models.gigs.GigAssignedAuthorizationBody,
        ): NetworkResult<app.pantopus.android.data.api.models.gigs.GigAssignedAuthorizationDto> =
            safeApiCall { api.continueAssignedAuthorization(gigId, body) }

        /** `GET /api/gigs/:gigId/change-orders` — list for poster/worker. */
        suspend fun changeOrders(gigId: String): NetworkResult<GigChangeOrdersResponse> = safeApiCall { api.changeOrders(gigId) }

        /** `POST /api/gigs/:gigId/change-orders` — propose a change. */
        suspend fun createChangeOrder(
            gigId: String,
            type: String,
            description: String,
            amountChange: Double? = null,
            timeChangeMinutes: Int? = null,
        ): NetworkResult<GigChangeOrderMutationResponse> =
            safeApiCall {
                api.createChangeOrder(
                    gigId,
                    CreateChangeOrderBody(
                        type = type,
                        description = description,
                        amountChange = amountChange,
                        timeChangeMinutes = timeChangeMinutes,
                    ),
                )
            }

        /** `POST .../change-orders/:orderId/approve` — counterparty approves. */
        suspend fun approveChangeOrder(
            gigId: String,
            orderId: String,
        ): NetworkResult<GigChangeOrderMutationResponse> = safeApiCall { api.approveChangeOrder(gigId, orderId) }

        /** `POST .../change-orders/:orderId/reject` — counterparty declines. */
        suspend fun rejectChangeOrder(
            gigId: String,
            orderId: String,
            reason: String? = null,
        ): NetworkResult<GigChangeOrderMutationResponse> =
            safeApiCall { api.rejectChangeOrder(gigId, orderId, RejectChangeOrderBody(reason = reason)) }

        /** `POST .../change-orders/:orderId/withdraw` — requester pulls their own. */
        suspend fun withdrawChangeOrder(
            gigId: String,
            orderId: String,
        ): NetworkResult<GigChangeOrderMutationResponse> = safeApiCall { api.withdrawChangeOrder(gigId, orderId) }

        suspend fun finalizeAcceptBid(
            gigId: String,
            bidId: String,
        ): NetworkResult<GigBidAcceptResponse> = safeApiCall { api.finalizeAcceptBid(gigId, bidId) }

        suspend fun abortAcceptBid(
            gigId: String,
            bidId: String,
        ): NetworkResult<GigBidAcceptResponse> = safeApiCall { api.abortAcceptBid(gigId, bidId) }

        suspend fun markCompleted(
            gigId: String,
            note: String? = null,
            photos: List<String>? = null,
        ): NetworkResult<MarkCompletedResponse> =
            safeApiCall {
                api.markCompleted(gigId, MarkCompletedBody(note = note, photos = photos))
            }

        suspend fun myGigs(
            limit: Int = 100,
            status: String? = null,
        ): NetworkResult<MyGigsResponse> = safeApiCall { api.myGigs(limit, status) }

        suspend fun boostGig(gigId: String): NetworkResult<BoostGigResponse> = safeApiCall { api.boostGig(gigId) }

        suspend fun completeGigAsPoster(
            gigId: String,
            expectedReview: String?,
        ): NetworkResult<CompleteGigResponse> = safeApiCall { api.completeGigAsPoster(gigId, ConfirmCompletionBody(expectedReview)) }

        suspend fun cancelGig(
            gigId: String,
            reason: String? = null,
        ): NetworkResult<CompleteGigResponse> = safeApiCall { api.cancelGig(gigId, CancelGigBody(reason = reason)) }

        /** `POST /api/gigs` — create a new gig. */
        suspend fun create(body: CreateGigBody): NetworkResult<CreateGigResponse> = adultAsk.asking { safeApiCall { api.createGig(body) } }

        /** `PATCH /api/gigs/:id` — owner edits an open gig (A13.8 P4 edit mode). */
        suspend fun update(
            id: String,
            body: CreateGigBody,
        ): NetworkResult<CreateGigResponse> =
            safeApiCall {
                if (body.expectedUpdatedAt == null) api.updateGig(id, body) else api.updateReviewedGig(id, body)
            }

        suspend fun updateQuiet(
            id: String,
            before: CreateGigBody,
            body: CreateGigBody,
        ): NetworkResult<CreateGigResponse> = safeApiCall { api.updateQuietGig(id, body.changesSince(before)) }
    }

/** Keep the generated wire names and omit unset properties, including those inside lists and locations. */
private fun CreateGigBody.changesSince(before: CreateGigBody): RequestBody {
    require(quietEdit == true && !expectedUpdatedAt.isNullOrBlank())
    val moshi = Moshi.Builder().build()
    val adapter = moshi.adapter(CreateGigBody::class.java)
    val original = adapter.toJsonValue(before) as Map<*, *>

    @Suppress("UNCHECKED_CAST")
    val current = adapter.toJsonValue(this) as Map<String, Any?>
    val fields = current.filter { (key, value) -> value != null && value != original[key] }.toMutableMap()
    if (before.deadline != null && deadline == null) fields["deadline"] = null
    if (before.estimatedDuration != null && estimatedDuration == null) fields["estimated_duration"] = null
    return moshi.adapter(Any::class.java).serializeNulls().toJson(fields).toRequestBody("application/json".toMediaType())
}
