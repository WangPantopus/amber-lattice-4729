@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * A host-side booking. `GET /bookings`, `GET /bookings/:id`, lifecycle actions
 * (`approve/decline/cancel/reschedule/no-show/reassign/nudge`),
 * manual `POST /bookings`, `POST /bookings/recurring`, and the customer
 * `GET /my-bookings`.
 *
 * `status` ∈ `pending|confirmed|cancelled|declined|completed|no_show`. Times are
 * UTC ISO. `intake_answers` is a flexible map; owner context is request-only.
 */
@JsonClass(generateAdapter = true)
data class BookingDto(
    val id: String,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
    @Json(name = "event_type_id") val eventTypeId: String? = null,
    /**
     * Resource bookings are `Booking` rows with `event_type_id = null` and
     * `resource_id` set. The `GET …/scheduling/bookings` host list selects `*`
     * and therefore returns `resource_id`, so A12 (home resources) can scope a
     * resource's bookings client-side. Always `null` for ordinary event-type
     * bookings, so this is additive for every other stream. The `/events`
     * union (home.js) deliberately omits `resource_id`, which is why the
     * resource surfaces read the host bookings list instead of the union.
     */
    @Json(name = "resource_id") val resourceId: String? = null,
    val status: String? = null,
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "end_at") val endAt: String? = null,
    @Json(name = "invitee_name") val inviteeName: String? = null,
    @Json(name = "invitee_email") val inviteeEmail: String? = null,
    @Json(name = "invitee_phone") val inviteePhone: String? = null,
    @Json(name = "invitee_user_id") val inviteeUserId: String? = null,
    @Json(name = "invitee_timezone") val inviteeTimezone: String? = null,
    @Json(name = "host_user_id") val hostUserId: String? = null,
    @Json(name = "intake_answers") val intakeAnswers: Map<String, Any?>? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "package_credit_id") val packageCreditId: String? = null,
    @Json(name = "previous_start_at") val previousStartAt: String? = null,
    @Json(name = "cancel_reason") val cancelReason: String? = null,
    /** Who cancelled it or turned it down; null when it was nobody with an account. */
    @Json(name = "cancelled_by") val cancelledBy: String? = null,
    @Json(name = "created_via") val createdVia: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    /** `GET /my-bookings` only: the booking page's slug while it is live, for "Book again". */
    @Json(name = "page_slug") val pageSlug: String? = null,
    /** Where it is done; at the customer's ("ask"), the detail is their address. */
    @Json(name = "location_mode") val locationMode: String? = null,
    @Json(name = "location_detail") val locationDetail: String? = null,
    /** The booking's money for this viewer; null when none is involved (Wave C). */
    val money: BookingMoneyDto? = null,
    /** A business's booking in words (Wave C): where it is, what it is, who it's with. */
    @Json(name = "where_text") val whereText: String? = null,
    @Json(name = "service_name") val serviceName: String? = null,
    @Json(name = "with_name") val withName: String? = null,
    /** In the answer to cancelling it: what became of its money. */
    @Json(name = "cancellation_payment") val cancellationPayment: CancellationPaymentDto? = null,
    /** Another time the business suggested (`booking_new_time`; contract 14, section 9). */
    @Json(name = "new_time") val newTime: BookingNewTimeDto? = null,
    @Json(name = "policy_snapshot") val policySnapshot: Map<String, Any?>? = null,
    /** On a business's list, for whoever runs its bookings: the last new time asked about. */
    val asked: AskedNewTimeDto? = null,
)

/** A fresh public choice for one cancelled visit. The host id is specific to this service. */
@JsonClass(generateAdapter = true)
data class SameProviderOption(
    @Json(name = "booking_id") val bookingId: String,
    @Json(name = "updated_at") val updatedAt: String,
    @Json(name = "page_slug") val pageSlug: String,
    @Json(name = "event_type_id") val eventTypeId: String,
    @Json(name = "service_slug") val serviceSlug: String,
    @Json(name = "host_id") val hostId: String,
    @Json(name = "host_name") val hostName: String,
)

@JsonClass(generateAdapter = true)
data class SameProviderResponse(
    val option: SameProviderOption? = null,
)

/** A new time to take or not, in the server's words. An answer counts only for [startAt]. */
@JsonClass(generateAdapter = true)
data class BookingNewTimeDto(
    /** "Gutter cleaning, new time". */
    val title: String = "",
    val line: String = "",
    val facts: List<String> = emptyList(),
    /** "If you do nothing, it stays on Thursday." */
    @Json(name = "nothing_line") val nothingLine: String? = null,
    @Json(name = "start_at") val startAt: String,
    val actions: List<BookingNewTimeActionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class BookingNewTimeActionDto(
    /** `booking_new_time_yes` ("Take Monday") or `booking_new_time_no` ("Keep Thursday"). */
    val kind: String = "",
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class BookingNewTimeAnswer(
    @Json(name = "start_at") val startAt: String,
    val accept: Boolean,
)

/** One attendee on a booking (seats / RSVP). */
@JsonClass(generateAdapter = true)
data class AttendeeDto(
    val id: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
    @Json(name = "user_id") val userId: String? = null,
    val email: String? = null,
    val name: String? = null,
    @Json(name = "rsvp_status") val rsvpStatus: String? = null,
)

/** Minimal event-type metadata returned alongside a booking detail. */
@JsonClass(generateAdapter = true)
data class BookingEventTypeRef(
    val id: String? = null,
    val name: String? = null,
    @Json(name = "location_mode") val locationMode: String? = null,
    /** How many it seats; more than one keeps a roster and a waitlist. */
    @Json(name = "seat_cap") val seatCap: Int? = null,
)

/** `GET /bookings`, `GET /my-bookings` — `{ bookings: [...] }`. */
@JsonClass(generateAdapter = true)
data class GetBookingsResponse(
    val bookings: List<BookingDto> = emptyList(),
)

/** `GET /bookings/:id` — booking + attendees + minimal event type. */
@JsonClass(generateAdapter = true)
data class BookingDetailResponse(
    val booking: BookingDto,
    val attendees: List<AttendeeDto> = emptyList(),
    val eventType: BookingEventTypeRef? = null,
    val participant: BookingParticipantDto? = null,
    val money: BookingMoneyDto? = null,
    val actions: BookingActionsDto? = null,
    @Json(name = "pay_link") val payLink: BookingPayLinkDto? = null,
    /** What a business's booking is and where, in words. */
    @Json(name = "service_name") val serviceName: String? = null,
    @Json(name = "where_text") val whereText: String? = null,
    /** The rooms and equipment it holds ("Room 2"), for the business's own team; never in a customer's answer. */
    @Json(name = "reserved_text") val reservedText: String? = null,
    /** What cancelling it does, for the business ("Priya gets $60.00 back."). */
    @Json(name = "cancel_text") val cancelText: String? = null,
    /** A cancelled or declined business booking that took a payment: what came of it, read only (Stripe isn't asked). */
    @Json(name = "cancellation_payment") val cancellationPayment: CancellationPaymentDto? = null,
    /** A quote's visit: its quote and what Cancel offers (Wave C follow-up 1). Null on any other booking. */
    @Json(name = "quote_visit") val quoteVisit: QuoteVisitDto? = null,
    /** Who it's with now, for someone who runs the business's bookings; null when that's nobody on the team. */
    @Json(name = "assigned_member") val assignedMember: BookingTeamPersonDto? = null,
    /** Who it can be given to, in order: Reassign's list as it comes. Absent unless the viewer runs bookings. */
    @Json(name = "reassign_candidates") val reassignCandidates: List<BookingTeamPersonDto>? = null,
)

/** Someone on a business's team, by the name the business sees in its chats (`GET /api/scheduling/bookings/:id`). */
@JsonClass(generateAdapter = true)
data class BookingTeamPersonDto(
    val id: String = "",
    val name: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** A quote's visit: never cancelled alone, so Cancel offers [cancelChoices] (empty while it can't be cancelled). */
@JsonClass(generateAdapter = true)
data class QuoteVisitDto(
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "cancel_choices") val cancelChoices: List<CancelChoiceDto> = emptyList(),
)

/** "Unschedule visit" or "Cancel job and refund deposit", in the server's words; one that's off says why. */
@JsonClass(generateAdapter = true)
data class CancelChoiceDto(
    /** `unschedule` · `cancel_job`: sent back as the cancel's `intent`. */
    val key: String = "",
    val label: String? = null,
    val detail: String? = null,
    val available: Boolean? = null,
    @Json(name = "why_not") val whyNot: String? = null,
)

/** Minimal signed-in participant capability; no owner or invitee details. */
@JsonClass(generateAdapter = true)
data class BookingParticipantDto(
    val role: String,
    @Json(name = "rsvp_status") val rsvpStatus: String? = null,
    @Json(name = "is_required") val isRequired: Boolean? = null,
)

/** Lifecycle-action responses (`approve/decline/cancel/reschedule/no-show/reassign`). */
@JsonClass(generateAdapter = true)
data class BookingResponse(
    val booking: BookingDto,
)

/**
 * `POST /bookings` (manual create) — `{ booking, manageToken, clientSecret }`.
 * `clientSecret` drives the Stripe payment for a priced event type's manual
 * booking; `manageToken` is the booker's one-time handle.
 */
@JsonClass(generateAdapter = true)
data class CreateBookingResponse(
    val booking: BookingDto,
    val manageToken: String? = null,
    val clientSecret: String? = null,
)

/** One session that couldn't be booked in a recurring series. */
@JsonClass(generateAdapter = true)
data class RecurringFailure(
    val start: String? = null,
    val error: String? = null,
    val message: String? = null,
)

/**
 * `POST /bookings/recurring` — `{ recurrenceGroupId, created, failed }`.
 * `created` are the booked sessions; `failed` reports per-session conflicts.
 */
@JsonClass(generateAdapter = true)
data class RecurringBookingsResponse(
    val recurrenceGroupId: String? = null,
    val created: List<BookingDto> = emptyList(),
    val failed: List<RecurringFailure> = emptyList(),
)

/** `POST /bookings/:id/rsvp` — `{ attendee: … }`. */
@JsonClass(generateAdapter = true)
data class AttendeeResponse(
    val attendee: AttendeeDto,
)

/** One day's count in the 30-day summary sparkline. */
@JsonClass(generateAdapter = true)
data class SummarySparkPoint(
    val date: String? = null,
    val count: Int = 0,
)

/** Per-event-type booking count in the summary breakdown. */
@JsonClass(generateAdapter = true)
data class SummaryByEventType(
    @Json(name = "event_type_id") val eventTypeId: String? = null,
    val count: Int = 0,
)

/**
 * `GET /bookings/summary` — Scheduling Hub headline metrics. Matches the live
 * `bookingMetricsService.getSummary` shape (the companion doc drifted).
 */
@JsonClass(generateAdapter = true)
data class BookingSummaryResponse(
    @Json(name = "bookingsThisMonth") val bookingsThisMonth: Int = 0,
    @Json(name = "bookingsLastMonth") val bookingsLastMonth: Int = 0,
    @Json(name = "deltaPct") val deltaPct: Int = 0,
    @Json(name = "upcomingCount") val upcomingCount: Int = 0,
    @Json(name = "noShowCount") val noShowCount: Int = 0,
    val sparkline: List<SummarySparkPoint> = emptyList(),
    val byEventType: List<SummaryByEventType> = emptyList(),
)

/** `POST /bookings/:id/apply-credit` — `{ ok, remaining }`. */
@JsonClass(generateAdapter = true)
data class ApplyCreditResponse(
    val ok: Boolean = true,
    val remaining: Int? = null,
)

// ─── Request bodies ────────────────────────────────────────────────────────

/** Body for `POST /bookings` (manual / on-behalf create). */
@JsonClass(generateAdapter = true)
data class CreateBookingRequest(
    @Json(name = "event_type_id") val eventTypeId: String,
    @Json(name = "start_at") val startAt: String,
    @Json(name = "duration_min") val durationMin: Int? = null,
    @Json(name = "invitee_name") val inviteeName: String? = null,
    @Json(name = "invitee_email") val inviteeEmail: String? = null,
    @Json(name = "invitee_phone") val inviteePhone: String? = null,
    @Json(name = "invitee_timezone") val inviteeTimezone: String? = null,
    @Json(name = "intake_answers") val intakeAnswers: Map<String, Any?>? = null,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
    /** The customer's, for a business's service done there. */
    val address: String? = null,
    /** The business's earlier booking this books again: its customer's account comes with it. */
    @Json(name = "from_booking_id") val fromBookingId: String? = null,
)

/** Body for `POST /bookings/rebook-account`: the form that books someone again, as it stands. */
@JsonClass(generateAdapter = true)
data class RebookAccountRequest(
    @Json(name = "from_booking_id") val fromBookingId: String,
    @Json(name = "invitee_name") val inviteeName: String,
    @Json(name = "invitee_email") val inviteeEmail: String,
    @Json(name = "invitee_phone") val inviteePhone: String,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
)

/** "Linked to Priya's Pantopus account", in the server's words; null when the booking would keep none. */
@JsonClass(generateAdapter = true)
data class RebookAccountResponse(
    val text: String? = null,
)

/** Body for `POST /bookings/recurring`. `sessions` = 1–52 ISO start times. */
@JsonClass(generateAdapter = true)
data class CreateRecurringRequest(
    @Json(name = "event_type_id") val eventTypeId: String,
    val sessions: List<String>,
    @Json(name = "invitee_name") val inviteeName: String? = null,
    @Json(name = "invitee_email") val inviteeEmail: String? = null,
    @Json(name = "invitee_timezone") val inviteeTimezone: String? = null,
    @Json(name = "owner_type") val ownerType: String? = null,
    @Json(name = "owner_id") val ownerId: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** Body for `POST /bookings/:id/approve`, `…/decline` and `…/cancel` (optional reason, which an approve has none of). */
@JsonClass(generateAdapter = true)
data class BookingReasonRequest(
    val reason: String? = null,
    /** Cancel on a quote's visit only: `unschedule` or `cancel_job`. */
    val intent: String? = null,
    val reviewed: ReviewedBooking? = null,
)

/** Body for `POST /bookings/:id/reschedule` (host). */
@JsonClass(generateAdapter = true)
data class HostRescheduleRequest(
    @Json(name = "start_at") val startAt: String,
    @Json(name = "host_user_id") val hostUserId: String? = null,
    val reason: String? = null,
    val reviewed: ReviewedBooking? = null,
)

/** Body for `POST /bookings/:id/reassign`. */
@JsonClass(generateAdapter = true)
data class ReassignRequest(
    @Json(name = "host_user_id") val hostUserId: String,
    val reason: String? = null,
    val reviewed: ReviewedBooking? = null,
)

/** Body for `POST /bookings/:id/nudge` (optional message). */
@JsonClass(generateAdapter = true)
data class NudgeRequest(
    val message: String? = null,
)

/** Body for `POST /bookings/:id/rsvp`. `status` ∈ `going|maybe|declined|pending`. */
@JsonClass(generateAdapter = true)
data class RsvpRequest(
    val status: String,
)

/** Body for `POST /bookings/:id/apply-credit`. */
@JsonClass(generateAdapter = true)
data class ApplyCreditRequest(
    @Json(name = "credit_id") val creditId: String,
)
