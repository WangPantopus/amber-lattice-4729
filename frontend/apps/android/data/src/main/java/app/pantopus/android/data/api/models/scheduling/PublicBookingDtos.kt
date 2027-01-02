@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * The public, unauthenticated invitee flow (backend origin `/api/public/…`).
 * `GET /book/:slug`, `…/slots`, `POST /book/:slug/:eventTypeSlug`, one-off
 * `GET/POST /book/o/:token`, manage `GET /booking/:token` + reschedule/cancel/
 * accept/decline, and waitlist join.
 *
 * First-class non-error states ride on `status` (`active|paused|unavailable|
 * expired`). Render `startLocal`, store UTC `start`. Persist the one-time
 * `manageToken`.
 */
@JsonClass(generateAdapter = true)
data class PublicPageView(
    val slug: String? = null,
    val title: String? = null,
    val tagline: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
    val intro: String? = null,
    val timezone: String? = null,
    val branding: Map<String, Any?>? = null,
    @Json(name = "owner_type") val ownerType: String? = null,
    /** A business's own id, to match the packages it sold; null for a person's or a home's page. */
    @Json(name = "owner_id") val ownerId: String? = null,
    @Json(name = "cancellation_policy") val cancellationPolicy: CancellationPolicyValue? = null,
)

/** The invitee-facing projection of an event type (public reads). */
@JsonClass(generateAdapter = true)
data class PublicEventTypeView(
    val id: String? = null,
    val name: String? = null,
    val slug: String? = null,
    val description: String? = null,
    val color: String? = null,
    val durations: List<Int> = emptyList(),
    @Json(name = "default_duration") val defaultDuration: Int? = null,
    @Json(name = "location_mode") val locationMode: String? = null,
    @Json(name = "location_detail") val locationDetail: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    /** What a business's service costs, whenever it's paid; null: nothing, or not said. [priceCents] is 0 when it's paid after. */
    @Json(name = "price_text") val priceText: String? = null,
    val currency: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "deposit_refundable") val depositRefundable: Boolean? = null,
    @Json(name = "refund_policy") val refundPolicy: String? = null,
    @Json(name = "cancellation_window_min") val cancellationWindowMin: Int? = null,
    @Json(name = "reschedule_cutoff_min") val rescheduleCutoffMin: Int? = null,
    @Json(name = "requires_approval") val requiresApproval: Boolean? = null,
    /** What is paid when booking; null or 0: nothing (Wave C). */
    @Json(name = "pay_now_cents") val payNowCents: Int? = null,
    @Json(name = "pay_now_text") val payNowText: String? = null,
    /** What cancelling gives back of it, in the server's words; null when nothing is paid now. */
    @Json(name = "refund_text") val refundText: String? = null,
    /** What is left to pay after; null: nothing. */
    @Json(name = "balance_text") val balanceText: String? = null,
    /** "$60.00 deposit now, $160.00 after". */
    @Json(name = "pay_text") val payText: String? = null,
    /** Where a business does it, in words ("They come to you"). */
    @Json(name = "where_text") val whereText: String? = null,
    /** It's done at the customer's: booking asks where that is. */
    @Json(name = "address_needed") val addressNeeded: Boolean? = null,
    /** Opaque revision of the terms shown for a business service, when provided. */
    @Json(name = "terms_revision") val termsRevision: String? = null,
    /** This server takes a waitlist request for one chosen provider; null from every server that doesn't. */
    @Json(name = "waitlist_with_provider") val waitlistWithProvider: Boolean? = null,
    @Json(name = "allow_invitee_cancel") val allowInviteeCancel: Boolean? = null,
    @Json(name = "allow_invitee_reschedule") val allowInviteeReschedule: Boolean? = null,
)

/** `GET /api/public/book/:slug` — page + status + bookable event types. */
@JsonClass(generateAdapter = true)
data class PublicBookingPageResponse(
    val page: PublicPageView? = null,
    val status: String? = null,
    val eventTypes: List<PublicEventTypeView> = emptyList(),
    /** What a business's page sells in advance, lowest price first; none from an older server. */
    val packages: List<PackageDto> = emptyList(),
)

/** `GET /api/public/book/:slug/:eventTypeSlug/slots`. Paused → empty + status. */
@JsonClass(generateAdapter = true)
data class PublicSlotsResponse(
    val eventType: PublicEventTypeView? = null,
    val timezone: String? = null,
    val status: String? = null,
    val slots: List<SlotDto> = emptyList(),
    /** Who the customer may ask for; empty unless two or more people share the service. */
    val hosts: List<BookableHostDto> = emptyList(),
    /** While the link can't be used: what else the business offers for the service. */
    @Json(name = "other_ways") val otherWays: OtherWaysDto? = null,
)

/** Someone who does a service, as customers are told: a first name, and an id made for that service alone. */
@JsonClass(generateAdapter = true)
data class BookableHostDto(
    val id: String,
    val name: String,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** `GET /api/public/book/o/:token` — one-off link landing. */
@JsonClass(generateAdapter = true)
data class OneOffBookingView(
    val eventType: PublicEventTypeView? = null,
    @Json(name = "single_use") val singleUse: Boolean = false,
    val slots: List<SlotDto> = emptyList(),
    val hosts: List<BookableHostDto> = emptyList(),
)

/** The booking returned by a public create. */
@JsonClass(generateAdapter = true)
data class PublicBookingRef(
    val id: String,
    val status: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "end_at") val endAt: String? = null,
    @Json(name = "requires_approval") val requiresApproval: Boolean? = null,
    @Json(name = "policy_snapshot") val policySnapshot: Map<String, Any?>? = null,
)

/** Page confirmation snippet returned on a successful book. */
@JsonClass(generateAdapter = true)
data class PublicConfirmPage(
    @Json(name = "confirmation_message") val confirmationMessage: String? = null,
    val timezone: String? = null,
)

/**
 * `POST /api/public/book/:slug/:eventTypeSlug` (and `…/book/o/:token`) →
 * 201 with the one-time `manageToken` (persist it) and a Stripe `clientSecret`
 * for priced bookings (paid flag + test mode).
 */
@JsonClass(generateAdapter = true)
data class PublicBookingCreatedResponse(
    val booking: PublicBookingRef,
    val eventType: PublicEventTypeView? = null,
    val page: PublicConfirmPage? = null,
    val manageToken: String? = null,
    val clientSecret: String? = null,
    @Json(name = "where_text") val whereText: String? = null,
    /** Who will do it, when the customer asked for someone. */
    @Json(name = "host_name") val hostName: String? = null,
    /** The package session that paid for it; null when none was used. */
    val credit: UsedCreditDto? = null,
    /** Present only for the original coupon reservation returned by a new checkout. */
    @Json(name = "coupon_reservation_version") val couponReservationVersion: String? = null,
)

/** One session of a package, used on a booking, and how many are left. */
@JsonClass(generateAdapter = true)
data class UsedCreditDto(
    val id: String,
    val remaining: Int = 0,
)

/** The booking row inside the manage view. */
@JsonClass(generateAdapter = true)
data class ManageBookingDetail(
    val id: String,
    val status: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "end_at") val endAt: String? = null,
    @Json(name = "invitee_name") val inviteeName: String? = null,
    @Json(name = "invitee_timezone") val inviteeTimezone: String? = null,
    @Json(name = "location_mode") val locationMode: String? = null,
    @Json(name = "location_detail") val locationDetail: String? = null,
    @Json(name = "previous_start_at") val previousStartAt: String? = null,
    @Json(name = "cancel_reason") val cancelReason: String? = null,
    @Json(name = "policy_snapshot") val policySnapshot: Map<String, Any?>? = null,
    /** Another time the business suggested, to answer here (contract 14, section 9); null: none, or it's switched off. */
    @Json(name = "new_time") val newTime: BookingNewTimeDto? = null,
) {
    /** As the answer to a suggested time says it stands now. */
    fun answered(now: ManageBookingDetail): ManageBookingDetail =
        copy(
            status = now.status ?: status,
            startAt = now.startAt ?: startAt,
            endAt = now.endAt ?: endAt,
            newTime = now.newTime,
        )
}

/** What the invitee can do, computed from policy + deadlines. */
@JsonClass(generateAdapter = true)
data class ManageActions(
    @Json(name = "can_cancel") val canCancel: Boolean? = null,
    @Json(name = "can_reschedule") val canReschedule: Boolean? = null,
    @Json(name = "invitee_cancel_allowed") val inviteeCancelAllowed: Boolean? = null,
    @Json(name = "invitee_reschedule_allowed") val inviteeRescheduleAllowed: Boolean? = null,
    @Json(name = "reschedule_deadline") val rescheduleDeadline: String? = null,
    @Json(name = "free_cancel_until") val freeCancelUntil: String? = null,
    @Json(name = "refund_estimate_cents") val refundEstimateCents: Int? = null,
    /** A business's booking: what cancelling now gives back, in words; absent: nothing to say about money. */
    @Json(name = "cancel_text") val cancelText: String? = null,
)

/** What became of the money of a booking that was cancelled. */
@JsonClass(generateAdapter = true)
data class CancellationPaymentDto(
    /** Written to the customer. */
    val message: String? = null,
    /** `succeeded`, `not_required`, `pending` (still being sent), `needs_review` or `unavailable` (couldn't be read). */
    val status: String? = null,
    /** `refund`, or `release` for a hold that comes off a card never charged. */
    val operation: String? = null,
    /** The same answer, written to the business that cancelled (`backTextForBusiness`); drawn as it comes. */
    @Json(name = "business_message") val businessMessage: String? = null,
    /** The money is still on its way back: cancelling again tries it again, and never twice. */
    @Json(name = "can_retry") val canRetry: Boolean? = null,
    /** What "Contact Pantopus support" in these sentences opens (a `mailto:` link); null when they don't say it. */
    @Json(name = "support_url") val supportUrl: String? = null,
)

/** Payment block on the manage view (null if free). */
@JsonClass(generateAdapter = true)
data class ManagePayment(
    @Json(name = "amount_total") val amountTotal: Int? = null,
    val currency: String? = null,
    @Json(name = "payment_status") val paymentStatus: String? = null,
    @Json(name = "paid_at") val paidAt: String? = null,
)

/** `GET /api/public/booking/:token` — the manage-your-booking view. */
@JsonClass(generateAdapter = true)
data class ManageBookingResponse(
    val booking: ManageBookingDetail,
    val actions: ManageActions? = null,
    val payment: ManagePayment? = null,
    val eventType: PublicEventTypeView? = null,
    val page: PublicPageView? = null,
    /** The customer's own address only for the account that booked. */
    @Json(name = "where_text") val whereText: String? = null,
    val money: BookingMoneyDto? = null,
    @Json(name = "cancellation_payment") val cancellationPayment: CancellationPaymentDto? = null,
    /** Only for the account that booked. */
    val business: BookedBusinessDto? = null,
    /** A quote's visit, for its customer: the job it belongs to (Wave C follow-up 1). Null on any other booking. */
    @Json(name = "quote_job") val quoteJob: QuoteJobDto? = null,
    /** Past its link's 90 days, opened by its customer from My bookings to read: nothing on it can be changed. */
    @Json(name = "read_only") val readOnly: Boolean? = null,
)

/** The job a quote's visit belongs to: what its card says of the visit, and the customer's Cancel job while it's there. */
@JsonClass(generateAdapter = true)
data class QuoteJobDto(
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "visit_text") val visitText: String? = null,
    @Json(name = "refund_deadline") val refundDeadline: String? = null,
    @Json(name = "cancel_job") val cancelJob: Boolean? = null,
    /** "Cancel job & get refund" with a deposit held. */
    @Json(name = "cancel_job_text") val cancelJobText: String? = null,
    /** "You get $96.00 back." */
    @Json(name = "cancel_text") val cancelText: String? = null,
)

/** `POST /api/public/booking/:token/{reschedule,cancel}` — `{ booking: … }`. */
@JsonClass(generateAdapter = true)
data class PublicBookingMutationResponse(
    val booking: PublicBookingRef,
)

/** `POST /api/public/booking/:token/new-time`: the booking as it stands after the answer. */
@JsonClass(generateAdapter = true)
data class PublicNewTimeResponse(
    val booking: ManageBookingDetail,
)

// ─── Request bodies ────────────────────────────────────────────────────────

/** Body for `POST /api/public/book/:slug/:eventTypeSlug` and `…/book/o/:token`. */
@JsonClass(generateAdapter = true)
data class PublicCreateBookingRequest(
    @Json(name = "start_at") val startAt: String,
    val name: String,
    val email: String,
    @Json(name = "duration_min") val durationMin: Int? = null,
    val phone: String? = null,
    val timezone: String? = null,
    val answers: Map<String, Any?>? = null,
    /** Where the customer is, for a service done there. */
    val address: String? = null,
    /** Wave E: a clipped mail coupon to take off this booking; left out when none is used. */
    @Json(name = "offer_redemption_id") val offerRedemptionId: String? = null,
    /** One session of a package the signed-in customer holds pays for it; never with a coupon. */
    @Json(name = "credit_id") val creditId: String? = null,
    /** Who they want to do it, from [PublicSlotsResponse.hosts]; left out for anyone. */
    @Json(name = "requested_host_id") val requestedHostId: String? = null,
    /** The review applies to the same account and terms, including on a one-use invitation. */
    @Json(name = "terms_revision") val termsRevision: String? = null,
    @Json(name = "expected_actor_id") val expectedActorId: String? = null,
)

/** Body for `POST /api/public/booking/:token/reschedule`. */
@JsonClass(generateAdapter = true)
data class PublicRescheduleRequest(
    @Json(name = "start_at") val startAt: String,
)

/** Body for `POST /api/public/booking/:token/cancel`. */
@JsonClass(generateAdapter = true)
data class PublicCancelRequest(
    val reason: String? = null,
)

/** Body for `POST /api/public/book/:slug/:eventTypeSlug/waitlist`. */
@JsonClass(generateAdapter = true)
data class PublicWaitlistJoinRequest(
    val email: String,
    val name: String? = null,
    @Json(name = "desired_from") val desiredFrom: String? = null,
    @Json(name = "desired_to") val desiredTo: String? = null,
    /** Signed-in requests must never become guest requests if the session ends in transit. */
    @Json(name = "account_only") val accountOnly: Boolean? = null,
    @Json(name = "client_request_id") val clientRequestId: String? = null,
    @Json(name = "expected_event_type_id") val expectedEventTypeId: String? = null,
    @Json(name = "terms_revision") val termsRevision: String? = null,
)

/** The waitlist row returned by a public join. */
@JsonClass(generateAdapter = true)
data class WaitlistJoinRef(
    val id: String,
    val status: String? = null,
)

/** `POST /api/public/book/:slug/:eventTypeSlug/waitlist` — `{ waitlist: … }`. */
@JsonClass(generateAdapter = true)
data class PublicWaitlistJoinResponse(
    val waitlist: WaitlistJoinRef,
)
