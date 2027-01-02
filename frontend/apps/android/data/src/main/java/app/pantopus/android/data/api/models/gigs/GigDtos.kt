@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.gigs

import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.connect.PayoutSetupDto
import app.pantopus.android.data.api.models.deals.AutomaticBookingDto
import app.pantopus.android.data.api.models.deals.BidScopeDto
import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.data.api.models.deals.GigRequirementDto
import app.pantopus.android.data.api.models.deals.RequirementPickDto
import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * How a task's price works, as the server says it in `price_style` on every reply about it
 * (`backend/services/gigPriceRules.js`, docs/product/gigs-set-prices). The app never works it out itself; null is an
 * older server's reply and reads as the older bidding.
 */
object GigPriceStyle {
    /** The poster's price: helpers say yes to it, or suggest a higher one once, and the poster picks. */
    const val SET_PRICE = "set_price"

    /** The poster's price: the first person with a verified home who accepts has the job. */
    const val NEED_NOW = "need_now"

    /** Each helper names a price. */
    const val QUOTES = "quotes"
}

/** Privacy-safe coarse location surfaced on map / in-bounds responses. */
@JsonClass(generateAdapter = true)
data class GigApproxLocation(
    val latitude: Double? = null,
    val longitude: Double? = null,
    val label: String? = null,
)

/** Creator / poster identity on a gig. Detail responses use the identity
 * serializer (`creator.displayName`, `creator.handle`); list joins may still
 * nest the legacy `User` row (`name`, `username`). */
@JsonClass(generateAdapter = true)
data class GigCreator(
    val id: String? = null,
    val username: String? = null,
    val name: String? = null,
    @Json(name = "displayName") val displayName: String? = null,
    val handle: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    @Json(name = "avatarUrl") val avatarUrl: String? = null,
    val verified: Boolean? = null,
    val badges: List<String>? = null,
    // Bid rows (`GET /api/gigs/:gigId/bids`) add the bidder's track record.
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "gigs_completed") val gigsCompleted: Int? = null,
    /** The identity serializer's kind: `business` when a business posted the task. */
    val type: String? = null,
    /** Offer history verified against payments. Absent on servers that only report raw completion totals. */
    @Json(name = "paid_task_count") val paidTaskCount: Int? = null,
) {
    fun resolvedDisplayName(): String =
        displayName?.takeIf { it.isNotEmpty() }
            ?: name?.takeIf { it.isNotEmpty() }
            ?: MadeUpUsername.chosen(handle)
            ?: MadeUpUsername.chosen(username)
            ?: "Someone nearby"

    fun resolvedHandle(): String? = MadeUpUsername.chosen(handle) ?: MadeUpUsername.chosen(username)

    fun resolvedVerified(): Boolean = verified == true || badges.orEmpty().contains("verified_resident")

    fun resolvedAvatarUrl(): String? =
        avatarUrl?.takeIf { it.isNotEmpty() }
            ?: profilePictureUrl?.takeIf { it.isNotEmpty() }
}

/**
 * One row from `GET /api/gigs` / `GET /api/gigs/nearby`. Mirrors the
 * GIG_LIST projection from `backend/routes/gigs.js`.
 */
@JsonClass(generateAdapter = true)
data class GigDto(
    val id: String,
    val title: String,
    val description: String? = null,
    val price: Double? = null,
    val category: String? = null,
    val status: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    val deadline: String? = null,
    @Json(name = "is_urgent") val isUrgent: Boolean? = null,
    val tags: List<String>? = null,
    @Json(name = "user_id") val userId: String? = null,
    @Json(name = "accepted_by") val acceptedBy: String? = null,
    @Json(name = "completion_review") val completionReview: String? = null,
    @Json(name = "accepted_at") val acceptedAt: String? = null,
    // Set the moment the worker starts. Both pre-start release routes
    // (`/reopen-bidding`, `/worker-release`) reject once this is non-null.
    @Json(name = "started_at") val startedAt: String? = null,
    // Set when the poster confirms completion — gates the Block 3D tip affordance.
    @Json(name = "owner_confirmed_at") val ownerConfirmedAt: String? = null,
    /** Work marked done: what happens without an answer, for its two sides, in the server's words. */
    @Json(name = "confirm_note") val confirmNote: String? = null,
    /** The poster reported a problem with work marked done: nothing is confirmed by itself. */
    @Json(name = "completion_problem_at") val completionProblemAt: String? = null,
    /** Ending a started task by agreement: where it stands for this reader. */
    val ending: GigEndingDto? = null,
    /** Something went wrong, and support looks at it: this reader's own cases. */
    @Json(name = "support_cases") val supportCases: GigCasesDto? = null,
    /** Before the start: a new time that was suggested, or the way to suggest one. */
    @Json(name = "new_time") val newTime: GigNewTimeDto? = null,
    /** The picked helper alone, on a paid task: they can't be paid out yet. */
    @Json(name = "payout_setup") val payoutSetup: PayoutSetupDto? = null,
    /** The reader blocked the other side of the task: their way out of it. */
    val blocked: GigBlockedDto? = null,
    /** One new visit, asked of this helper in private: it never goes to anybody else. */
    @Json(name = "private_visit") val privateVisit: Boolean? = null,
    @Json(name = "delivery_proof_required") val deliveryProofRequired: Boolean? = null,
    /** What the poster filled in for this kind of task, as this reader may read it, and a line under it. */
    val answers: List<GigAnswerDto>? = null,
    @Json(name = "answers_note") val answersNote: String? = null,
    @Json(name = "scheduled_start") val scheduledStart: String? = null,
    @Json(name = "payment_status") val paymentStatus: String? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    // Phase 5 — worker acknowledgement ("I'm on it") while `assigned`.
    @Json(name = "worker_ack_status") val workerAckStatus: String? = null,
    @Json(name = "worker_ack_updated_at") val workerAckUpdatedAt: String? = null,
    // Phase 5b — ETA accompanying a `running_late` acknowledgement.
    @Json(name = "worker_ack_eta_minutes") val workerAckEtaMinutes: Int? = null,
    // Timestamp of the poster's last "Remind worker" nudge. The backend
    // enforces a 15-minute cooldown off this column
    // (`backend/routes/gigs.js:5769`), mirrored on the detail button.
    @Json(name = "last_worker_reminder_at") val lastWorkerReminderAt: String? = null,
    @Json(name = "engagement_mode") val engagementMode: String? = null,
    /** How its price works: one of [GigPriceStyle], or `open_bids` for the older bidding. */
    @Json(name = "price_style") val priceStyle: String? = null,
    @Json(name = "schedule_type") val scheduleType: String? = null,
    @Json(name = "pay_type") val payType: String? = null,
    @Json(name = "task_archetype") val taskArchetype: String? = null,
    // Explicit V2 ("Magic Task") discriminator. `false` → sparse V1 legacy
    // layout; `null`/`true` → rich V2 surface (awarded legacy without the
    // flag still falls back to V1 in projection).
    @Json(name = "is_v2") val isV2: Boolean? = null,
    @Json(name = "pickup_address") val pickupAddress: String? = null,
    @Json(name = "dropoff_address") val dropoffAddress: String? = null,
    /** Owner-visible free-text address on `GET /api/gigs/:id` (A13.8 P4 edit prefill). */
    @Json(name = "exact_address") val exactAddress: String? = null,
    /** Uploaded photo URLs from `GET /api/gigs/:id` — prefill the V1 editor's grid (P4). */
    val attachments: List<String>? = null,
    @Json(name = "bid_count") val bidCount: Int? = null,
    // The server sends the viewer's saved state as `viewer_has_saved` (as web reads it).
    @Json(name = "viewer_has_saved") val savedByUser: Boolean? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    /** Spatial-RPC rows (browse sections, spatial list path) carry meters. */
    @Json(name = "distance_meters") val distanceMeters: Double? = null,
    /** First attachment URL, enriched server-side for thumbnails. */
    @Json(name = "first_image") val firstImage: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "approx_location") val approxLocation: GigApproxLocation? = null,
    /** True when the viewer may see exact coordinates (owner or assigned worker). */
    @Json(name = "locationUnlocked") val locationUnlocked: Boolean? = null,
    /** Privacy-adjusted coordinates from `GET /api/gigs/:id`. */
    val location: GigCoordinate? = null,
    @Json(name = "exact_city") val exactCity: String? = null,
    @Json(name = "exact_state") val exactState: String? = null,
    /** `flexible` / `standard` / `strict` — composer edit prefill (`gigs.js:642`). */
    @Json(name = "cancellation_policy") val cancellationPolicy: String? = null,
    /** Hours, `Joi.number().positive()`. Composer edit prefill. */
    @Json(name = "estimated_duration") val estimatedDuration: Double? = null,
    /** Errand / shopping line items (`Gig.items` jsonb). Composer edit prefill. */
    val items: List<GigItemDto>? = null,
    /**
     * Sibling of [isUrgent] — the backend gates the live fulfillment
     * routes on `is_urgent || starts_asap` (`gigs.js:8703`).
     */
    @Json(name = "starts_asap") val startsAsap: Boolean? = null,
    @Json(name = "creator") val creator: GigCreator? = null,
    @Json(name = "User") val legacyCreator: GigCreator? = null,
    /** List rows carry the poster's photo on its own, beside no `creator`. */
    @Json(name = "poster_profile_picture_url") val posterPhotoUrl: String? = null,
    /** What the job must include (`gig_scope`): empty when the poster chose none, null on a task from before. */
    val requirements: List<GigRequirementDto>? = null,
    /** Goes up when what a bid answers changes; a bid names the one it was written for. */
    @Json(name = "scope_version") val scopeVersion: Int? = null,
    /** Last write to the task. An editor returns to the latest version if this has changed. */
    @Json(name = "updated_at") val updatedAt: String? = null,
    /** The private detail response names the helper separately from the accepted_by account ID. */
    @Json(name = "acceptedBy") val acceptedHelper: GigCreator? = null,
    @Json(name = "worker_completed_at") val workerCompletedAt: String? = null,
    /** The poster's window. */
    @Json(name = "time_window_start") val timeWindowStart: String? = null,
    @Json(name = "time_window_end") val timeWindowEnd: String? = null,
    /** The clock at the task (`gig_scope`): a helper's "10 to 11 AM" is meant there. */
    @Json(name = "time_zone") val timeZone: String? = null,
    /** Pantopus booked its helper by itself; for its two people alone. */
    @Json(name = "automatic_booking") val automaticBooking: AutomaticBookingDto? = null,
    /** Which version of the task this is, for whoever may answer it: goes back unchanged with their offer (`deal_auto_hire`). */
    @Json(name = "read_key") val readKey: String? = null,
) {
    fun posterIdentity(): GigCreator? = creator ?: legacyCreator

    /** The poster's price stands: helpers say yes to it (`set_price`) or the first to accept has the job (`need_now`). */
    val hasPostedPrice: Boolean get() = priceStyle == GigPriceStyle.SET_PRICE || priceStyle == GigPriceStyle.NEED_NOW

    /** The backend's own gate on `/status` + `/active-status`. */
    fun usesLiveFulfillment(): Boolean = isUrgent == true || startsAsap == true
}

/** Nested `{ latitude, longitude }` on gig detail responses. */
@JsonClass(generateAdapter = true)
data class GigCoordinate(
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/**
 * Paging envelope emitted by the **spatial** branch of `GET /api/gigs`
 * (`backend/routes/gigs.js:2388`). Keys are already camelCase on the wire.
 * The non-spatial branch omits it and returns an exact `total` instead
 * (`backend/routes/gigs.js:2588`).
 */
@JsonClass(generateAdapter = true)
data class GigsListPagination(
    val limit: Int? = null,
    val offset: Int? = null,
    val hasMore: Boolean? = null,
)

/** Envelope from `/api/gigs`. */
@JsonClass(generateAdapter = true)
data class GigsListResponse(
    val gigs: List<GigDto>,
    val total: Int? = null,
    val radiusMeters: Int? = null,
    /** Present only on the spatial branch — see [GigsListPagination]. */
    val pagination: GigsListPagination? = null,
) {
    /**
     * Whether another page exists after the one just decoded. Preference
     * order matches what the backend actually sends: the spatial branch's
     * explicit `pagination.hasMore`, then the non-spatial branch's exact
     * `total`, and only then the "did we get a full page" heuristic.
     */
    fun hasMorePages(
        offset: Int,
        limit: Int,
    ): Boolean {
        pagination?.hasMore?.let { return it }
        total?.let { return offset + gigs.size < it }
        return gigs.size >= limit
    }
}

/** Save / unsave envelope from `POST /api/gigs/:id/save`. */
@JsonClass(generateAdapter = true)
data class GigSaveResponse(
    val message: String? = null,
    val saved: Boolean? = null,
)

/** Backend recenter hint for empty map viewports. */
@JsonClass(generateAdapter = true)
data class GigsNearestActivityCenter(
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** Envelope from `GET /api/gigs/in-bounds`. */
@JsonClass(generateAdapter = true)
data class GigsInBoundsResponse(
    val gigs: List<GigDto>,
    @Json(name = "nearest_activity_center") val nearestActivityCenter: GigsNearestActivityCenter? = null,
)

/** Envelope from `GET /api/gigs/:id`. */
@JsonClass(generateAdapter = true)
data class GigDetailResponse(
    val gig: GigDto,
)

/** One bid on a gig. */
@JsonClass(generateAdapter = true)
data class GigBidDto(
    val id: String,
    @Json(name = "user_id") val userId: String? = null,
    @Json(name = "bid_amount") val bidAmount: Double? = null,
    val amount: Double? = null,
    val status: String? = null,
    /** Pantopus is booking this one for its poster, and asks their bank. [status] says something else to every version of the app. */
    @Json(name = "being_booked") val beingBooked: Boolean? = null,
    /** On a task that says what it includes: where the bid stands, in the server's one word for it. */
    val badge: DealBadgeDto? = null,
    val message: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    // Phase 5 — counter-offer fields (`POST .../bids/:bidId/counter`).
    @Json(name = "counter_amount") val counterAmount: Double? = null,
    @Json(name = "counter_status") val counterStatus: String? = null,
    @Json(name = "counter_message") val counterMessage: String? = null,
    @Json(name = "countered_at") val counteredAt: String? = null,
    val bidder: GigCreator? = null,
    @Json(name = "User") val legacyBidder: GigCreator? = null,
    @Json(name = "gig_id") val gigId: String? = null,
    /** An offer on a set price suggests another one, or says yes to the posted one. */
    @Json(name = "is_suggested_price") val isSuggestedPrice: Boolean? = null,
    @Json(name = "bidder_verified_home") val bidderVerifiedHome: Boolean? = null,
    /** No finished task yet: "New here". */
    @Json(name = "bidder_is_new") val bidderIsNew: Boolean? = null,
    @Json(name = "bidder_distance_miles") val bidderDistanceMiles: Double? = null,
    /** When the offer lapses if nobody is picked. */
    @Json(name = "expires_at") val expiresAt: String? = null,
) {
    fun bidderIdentity(): GigCreator? = bidder ?: legacyBidder

    /** They live at a verified home. A verified account alone doesn't say so. */
    fun hasVerifiedHome(): Boolean = bidderVerifiedHome ?: bidderIdentity()?.badges.orEmpty().contains("verified_resident")

    /** A counter from the poster is outstanding on this bid. */
    val hasPendingCounter: Boolean get() = counterStatus == "pending" && counterAmount != null

    /** Pantopus keeps this helper for the poster, for a while. */
    val isReserved: Boolean get() = badge?.key == "reserved"
}

/** Envelope from `GET /api/gigs/:gigId/bids`. */
@JsonClass(generateAdapter = true)
data class GigBidsResponse(
    val bids: List<GigBidDto>,
)

/** Envelope from `GET /api/gigs/:gigId/chat-room`. */
@JsonClass(generateAdapter = true)
data class GigChatRoomResponse(
    val roomId: String,
    val topicId: String? = null,
    val gigOwnerId: String? = null,
    /** Set for the owner and staff of the business that posted the task: they answer its room as the business. */
    val asBusinessUserId: String? = null,
    /** The assigned worker's name, set with [asBusinessUserId]. */
    val workerName: String? = null,
)

/**
 * User summary nested on a gig question row. The server names the asker and
 * the answerer by `displayName` (their Local Profile, or the business).
 */
@JsonClass(generateAdapter = true)
data class GigQuestionUser(
    val id: String? = null,
    val displayName: String? = null,
    val username: String? = null,
    @Json(name = "first_name") val firstName: String? = null,
    @Json(name = "last_name") val lastName: String? = null,
    val name: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
)

/** One row from `GET /api/gigs/:gigId/questions`. */
@JsonClass(generateAdapter = true)
data class GigQuestionDto(
    val id: String,
    @Json(name = "gig_id") val gigId: String,
    val question: String,
    val answer: String? = null,
    @Json(name = "question_attachments") val questionAttachments: List<String>? = null,
    @Json(name = "answer_attachments") val answerAttachments: List<String>? = null,
    @Json(name = "answered_at") val answeredAt: String? = null,
    @Json(name = "is_pinned") val isPinned: Boolean? = null,
    @Json(name = "upvote_count") val upvoteCount: Int? = null,
    val status: String,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    val asker: GigQuestionUser? = null,
    val answerer: GigQuestionUser? = null,
    @Json(name = "answerer_display_name") val answererDisplayName: String? = null,
) {
    val isAnswered: Boolean get() = status == "answered"
}

/** Envelope from `GET /api/gigs/:gigId/questions`. */
@JsonClass(generateAdapter = true)
data class GigQuestionsResponse(
    val questions: List<GigQuestionDto>,
)

/** Envelope from ask/answer mutations. */
@JsonClass(generateAdapter = true)
data class GigQuestionMutationResponse(
    val question: GigQuestionDto,
)

/** Body for `POST /api/gigs/:gigId/questions`. */
@JsonClass(generateAdapter = true)
data class AskGigQuestionBody(
    val question: String,
    val attachments: List<String>? = null,
)

/** Body for `POST /api/gigs/:gigId/questions/:questionId/answer`. */
@JsonClass(generateAdapter = true)
data class AnswerGigQuestionBody(
    val answer: String,
    val attachments: List<String>? = null,
)

/** `POST /api/gigs/:gigId/bids` body. */
@JsonClass(generateAdapter = true)
data class PlaceBidBody(
    @Json(name = "bid_amount") val bidAmount: Double,
    val message: String? = null,
    @Json(name = "proposed_time") val proposedTime: String? = null,
    /** A yes to the price on the screen: refused (409 `PRICE_CHANGED`) when the price has moved since. */
    @Json(name = "at_posted_price") val atPostedPrice: Boolean? = null,
    /** The helper's own time and what they include (`gig_scope`). */
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    val scope: BidScopeDto? = null,
    /** The task as it was shown when they began to answer; left out where it wasn't shown. */
    @Json(name = "read_key") val readKey: String? = null,
)

/** `POST /api/gigs/:gigId/bids` envelope. */
@JsonClass(generateAdapter = true)
data class PlaceBidResponse(
    val bid: GigBidDto? = null,
    val message: String? = null,
)

/**
 * Response from `POST /api/gigs/:gigId/bids/:bidId/accept`.
 * Paid gigs return PaymentSheet params and stay in `pending_payment`
 * until `finalize-accept` succeeds; free gigs may already be accepted.
 */
@JsonClass(generateAdapter = true)
data class GigBidAcceptResponse(
    val bid: GigBidDto? = null,
    val message: String? = null,
    val requiresPaymentSetup: Boolean? = null,
    val authorizationReady: Boolean? = null,
    val paymentStatus: String? = null,
    val providerStatus: String? = null,
    val amountCents: Int? = null,
    val currency: String? = null,
    val isSetupIntent: Boolean? = null,
    val payment: PaymentPayload? = null,
    val publishableKey: String? = null,
    val clientSecret: String? = null,
    val paymentId: String? = null,
    val setupIntentId: String? = null,
    val paymentIntentId: String? = null,
    val ephemeralKey: String? = null,
    val customer: String? = null,
    val customerId: String? = null,
) {
    fun sheetParams(): PaymentIntentSheetParamsDto =
        PaymentIntentSheetParamsDto(
            clientSecret = clientSecret ?: payment?.clientSecret,
            paymentIntentId = paymentIntentId ?: payment?.paymentIntentId,
            customer = customer ?: customerId,
            ephemeralKey = ephemeralKey,
            publishableKey = publishableKey,
            isSetupIntent = isSetupIntent,
        )

    @JsonClass(generateAdapter = true)
    data class PaymentPayload(
        val clientSecret: String? = null,
        val paymentId: String? = null,
        val setupIntentId: String? = null,
        val paymentIntentId: String? = null,
    )
}

/**
 * Body for `POST /api/gigs/:gigId/mark-completed`. The Delivery Proof
 * sheet sends the optional `note` plus `photos` (proof-of-delivery URLs
 * uploaded first via `POST /api/files/upload`); the backend stores them
 * as `completion_photos`. `checklist` is omitted.
 */
@JsonClass(generateAdapter = true)
data class MarkCompletedBody(
    val note: String? = null,
    val photos: List<String>? = null,
)

/** Response envelope from the mark-completed endpoint. */
@JsonClass(generateAdapter = true)
data class MarkCompletedResponse(
    val message: String? = null,
    val gig: WorkerCompletionReceipt? = null,
)

/** Saved proof returned by the existing worker-completion endpoint. */
@JsonClass(generateAdapter = true)
data class WorkerCompletionReceipt(
    val id: String,
    val status: String? = null,
    @Json(name = "accepted_by") val acceptedBy: String? = null,
    @Json(name = "worker_completed_at") val workerCompletedAt: String? = null,
    @Json(name = "completion_note") val completionNote: String? = null,
    @Json(name = "completion_photos") val completionPhotos: List<String>? = null,
)

/**
 * Body for `POST /api/gigs`. Mirrors the subset of the backend's
 * `createGigSchema` the Post-a-Task wizard surfaces
 * (`backend/routes/gigs.js:425`). Optional fields are nullable so Moshi
 * omits them from the JSON when unset.
 */
@JsonClass(generateAdapter = true)
data class CreateGigBody(
    val title: String,
    val description: String,
    val category: String? = null,
    val price: Double,
    @Json(name = "pay_type") val payType: String? = null,
    @Json(name = "schedule_type") val scheduleType: String? = null,
    @Json(name = "scheduled_start") val scheduledStart: String? = null,
    @Json(name = "task_format") val taskFormat: String? = null,
    val attachments: List<String>? = null,
    // E.1 — composer picker-sheet fields. Optional, so Moshi omits them
    // from the JSON when unset.
    val deadline: String? = null,
    @Json(name = "cancellation_policy") val cancellationPolicy: String? = null,
    @Json(name = "is_urgent") val isUrgent: Boolean? = null,
    val tags: List<String>? = null,
    /** Hours (`Joi.number().positive()`, `gigs.js:433`). */
    @Json(name = "estimated_duration") val estimatedDuration: Double? = null,
    /** Errand / shopping line items (`gigs.js:487`). */
    val items: List<GigItemDto>? = null,
    /** "instant_accept" | "curated_offers" | "quotes"; an edit omits it, as a task keeps the way it was posted. */
    @Json(name = "engagement_mode") val engagementMode: String? = null,
    /** Need now: people nearby hear of it at once. */
    @Json(name = "starts_asap") val startsAsap: Boolean? = null,
    /** The saved card a paid Need now task is held on when someone accepts. */
    @Json(name = "hold_payment_method_id") val holdPaymentMethodId: String? = null,
    /** What the job must include (`gig_scope`); left out while the switch is off. */
    val requirements: List<RequirementPickDto>? = null,
    /** Required on create; an edit omits it to keep the stored point. */
    val location: CreateGigLocation?,
    /** PATCH only. Echo the original server value, including its offset and fractional seconds. */
    @Json(name = "expected_updated_at") val expectedUpdatedAt: String? = null,
    @Json(name = "quiet_edit") val quietEdit: Boolean? = null,
    /** An edit moves both ends of the poster’s existing window with its start. */
    @Json(name = "time_window_start") val timeWindowStart: String? = null,
    @Json(name = "time_window_end") val timeWindowEnd: String? = null,
)

/**
 * Nested `location` object the backend requires
 * (`backend/routes/gigs.js:521`).
 */
@JsonClass(generateAdapter = true)
data class CreateGigLocation(
    val mode: String,
    val latitude: Double,
    val longitude: Double,
    val address: String,
    val city: String? = null,
    val state: String? = null,
    val zip: String? = null,
    val homeId: String? = null,
)

/** Envelope from `POST /api/gigs`. */
@JsonClass(generateAdapter = true)
data class CreateGigResponse(
    val gig: GigDto,
    val message: String? = null,
)

/**
 * Body for `POST /api/gigs/:gigId/start`: the assignment terms the screen
 * displayed. The route answers 409 `ASSIGNMENT_CHANGED` when they no longer
 * match its own read. Moshi omits null fields; the route reads an absent field
 * as a displayed null, so a screen without price, assignment time and payment
 * sends `{}` and keeps the route's prior behavior.
 */
@JsonClass(generateAdapter = true)
data class StartGigBody(
    val expectedAcceptedAt: String? = null,
    val expectedPrice: Double? = null,
    val expectedPaymentId: String? = null,
)
