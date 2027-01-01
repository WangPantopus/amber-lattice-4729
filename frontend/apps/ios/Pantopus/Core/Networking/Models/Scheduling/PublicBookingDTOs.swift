//
//  PublicBookingDTOs.swift
//  Pantopus
//
//  DTOs for the PUBLIC invitee booking flow — route `/api/public/book*` and
//  `/api/public/booking/:token*` (all `authenticated:false`). Slug = booking
//  PAGE slug. `manageToken` is returned once on create — PERSIST it. See
//  `reference/calendarly-backend-api.md` → Public Scheduling Booking Flow.
//

import Foundation

/// The public-facing booking-page view (subset of `BookingPageDTO`).
public struct PublicPageView: Decodable, Sendable, Hashable {
    public let slug: String?
    public let title: String?
    public let tagline: String?
    public let avatarURL: String?
    public let intro: String?
    public let timezone: String?
    public let branding: JSONValue?
    public let ownerType: String?
    public let cancellationPolicy: JSONValue?
    public let confirmationMessage: String?
    /// The business whose page it is; never a person's or a home's.
    public var ownerId: String?

    enum CodingKeys: String, CodingKey {
        case ownerId = "owner_id"
        case slug
        case title
        case tagline
        case avatarURL = "avatar_url"
        case intro
        case timezone
        case branding
        case ownerType = "owner_type"
        case cancellationPolicy = "cancellation_policy"
        case confirmationMessage = "confirmation_message"
    }
}

/// The public-facing event-type view (only safe fields; no host eligibility).
public struct PublicEventTypeView: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let slug: String?
    public let description: String?
    public let color: String?
    public let durations: [Int]?
    public let defaultDuration: Int?
    /// In-memory choice only. An opening must still match the service and the offered interval.
    var selectedDuration: Int?
    public let locationMode: String?
    public let locationDetail: String?
    public let priceCents: Int?
    public let currency: String?
    public let depositCents: Int?
    public let depositRefundable: Bool?
    public let refundPolicy: String?
    public let cancellationWindowMin: Int?
    public let rescheduleCutoffMin: Int?
    public let requiresApproval: Bool?
    /// Sent with the service's times, not with its page.
    public var questions: [EventTypeQuestionDTO]?
    /// What a business's service costs, in the server's words; nil where it doesn't say.
    public var priceText: String?
    /// What is paid when booking, in the server's words (business Wave C); nil when nothing is.
    public var payNowText: String?
    public var payNowCents: Int?
    /// What is left to pay after a deposit; nil when it is all paid now.
    public var balanceText: String?
    /// What cancelling gives back of it, in the server's words; nil when nothing is paid when booking.
    public var refundText: String?
    /// What is paid and when, in one line ("Pay after the visit").
    public var payText: String?
    /// Where it happens, in the server's words, for a business's service; nil or missing draws no place.
    public var whereText: String?
    /// The customer's address goes with the booking: it is done at theirs.
    public var addressNeeded: Bool?
    /// The service terms shown with the offered times, when supplied by the server.
    public var termsRevision: String?
    /// The server takes a waitlist request for one person; missing where it takes one only for anyone.
    public var waitlistWithProvider: Bool?

    enum CodingKeys: String, CodingKey {
        case id, name, slug
        case description
        case color
        case durations
        case defaultDuration = "default_duration"
        case locationMode = "location_mode"
        case locationDetail = "location_detail"
        case priceCents = "price_cents"
        case currency
        case depositCents = "deposit_cents"
        case depositRefundable = "deposit_refundable"
        case refundPolicy = "refund_policy"
        case cancellationWindowMin = "cancellation_window_min"
        case rescheduleCutoffMin = "reschedule_cutoff_min"
        case requiresApproval = "requires_approval"
        case questions
        case priceText = "price_text"
        case payNowText = "pay_now_text"
        case payNowCents = "pay_now_cents"
        case balanceText = "balance_text"
        case payText = "pay_text"
        case refundText = "refund_text"
        case whereText = "where_text"
        case addressNeeded = "address_needed"
        case termsRevision = "terms_revision"
        case waitlistWithProvider = "waitlist_with_provider"
    }
}

/// `GET /api/public/book/:slug` → page + status + event types.
public struct PublicBookView: Decodable, Sendable, Hashable {
    public let page: PublicPageView
    /// `active` | `paused` — render paused honestly (not an error).
    public let status: SchedulingStatus
    public let eventTypes: [PublicEventTypeView]
    /// The session packages a business sells, lowest price first; missing from an older server.
    public var packages: [PublicPackageView]?
}

/// A session package as a customer sees it: only one that can be bought now is listed.
public struct PublicPackageView: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let sessionsCount: Int
    public let priceCents: Int
    public let currency: String?
    /// The one service it is for; nil when it is good for any.
    public let eventType: Service?

    public struct Service: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
    }

    enum CodingKeys: String, CodingKey {
        case id, name, currency
        case sessionsCount = "sessions_count"
        case priceCents = "price_cents"
        case eventType = "event_type"
    }
}

/// `GET /api/public/book/:slug/packages/:packageId` → `{ package }`.
public struct PublicPackageResponse: Decodable, Sendable {
    public let package: PublicPackageView
}

/// `GET /api/public/book/:slug/:eventTypeSlug/slots` → event type + tz + status
/// + slots. Paused pages return `status:'paused'` with empty `slots`.
public struct PublicSlotsResponse: Decodable, Sendable, Hashable {
    public let eventType: PublicEventTypeView
    public let timezone: String?
    public let status: SchedulingStatus
    public let slots: [SlotDTO]
    /// Who can do it, when a customer can choose; missing from an older server.
    public let hosts: [BookingHostDTO]?
}

/// Someone who does a business's service, as a customer picks them. `id` is made for this service alone.
public struct BookingHostDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// Their first name.
    public let name: String
    public let avatarUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, name
        case avatarUrl = "avatar_url"
    }
}

/// `GET /api/public/book/o/:token` → one-off link view.
public struct OneOffBookView: Decodable, Sendable, Hashable {
    public let eventType: PublicEventTypeView
    public let singleUse: Bool?
    public let slots: [SlotDTO]
    public let hosts: [BookingHostDTO]?

    enum CodingKeys: String, CodingKey {
        case eventType
        case singleUse = "single_use"
        case slots
        case hosts
    }
}

/// Body for `POST /api/public/book/:slug/:eventTypeSlug` and `POST
/// /api/public/book/o/:token` — the invitee commit. Public, so no owner fields.
public struct PublicBookingCreateRequest: Encodable, Sendable {
    public let startAt: String
    public var durationMin: Int?
    public let name: String
    public let email: String
    public var phone: String?
    public var timezone: String?
    /// Dynamic intake answers keyed by question.
    public var answers: JSONValue?
    /// Where they should come, when `address_needed`.
    public var address: String?
    /// Wave E: a clipped mail coupon to take off this booking's price; left out when there is none.
    public var offerRedemptionId: String?
    /// Who the customer picked to do it; left out for anyone.
    public var requestedHostId: String?
    /// One session of a package they bought, in place of paying.
    public var creditId: String?
    public var termsRevision: String?
    /// The account reviewing the booking, independent of the recipient. A guest explicitly sends null.
    public var expectedActorId: JSONValue?

    enum CodingKeys: String, CodingKey {
        case address
        case requestedHostId = "requested_host_id"
        case termsRevision = "terms_revision"
        case expectedActorId = "expected_actor_id"
        case creditId = "credit_id"
        case offerRedemptionId = "offer_redemption_id"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case name
        case email
        case phone
        case timezone
        case answers
    }

    public init(
        startAt: String,
        name: String,
        email: String,
        durationMin: Int? = nil,
        phone: String? = nil,
        timezone: String? = nil,
        answers: JSONValue? = nil,
        address: String? = nil
    ) {
        self.address = address
        self.startAt = startAt
        self.name = name
        self.email = email
        self.durationMin = durationMin
        self.phone = phone
        self.timezone = timezone
        self.answers = answers
    }
}

/// The booking shape returned by the public create / manage endpoints.
public struct PublicBookingDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let status: String
    public let startAt: String?
    public let endAt: String?
    public let inviteeName: String?
    public let inviteeTimezone: String?
    public let locationMode: String?
    public let locationDetail: String?
    public let requiresApproval: Bool?
    public let previousStartAt: String?
    public let cancelReason: String?
    public let policySnapshot: JSONValue?

    enum CodingKeys: String, CodingKey {
        case id
        case status
        case startAt = "start_at"
        case endAt = "end_at"
        case inviteeName = "invitee_name"
        case inviteeTimezone = "invitee_timezone"
        case locationMode = "location_mode"
        case locationDetail = "location_detail"
        case requiresApproval = "requires_approval"
        case previousStartAt = "previous_start_at"
        case cancelReason = "cancel_reason"
        case policySnapshot = "policy_snapshot"
    }
}

/// Page confirmation fields echoed back on a public create.
public struct PublicCreatePage: Decodable, Sendable, Hashable {
    public let confirmationMessage: String?
    public let timezone: String?

    enum CodingKeys: String, CodingKey {
        case confirmationMessage = "confirmation_message"
        case timezone
    }
}

/// `POST /api/public/book/:slug/:eventTypeSlug` (and one-off) → 201. Carries
/// the one-time `manageToken` (PERSIST it) and `clientSecret` if priced.
public struct PublicBookingCreateResponse: Decodable, Sendable, Hashable {
    public let booking: PublicBookingDTO
    public let eventType: PublicEventTypeView?
    public let page: PublicCreatePage?
    /// The invitee's only handle for manage/reschedule/cancel/.ics — PERSIST it.
    public let manageToken: String
    /// Stripe payment-intent secret when the event type is priced.
    public let clientSecret: String?
}

/// The manage-token actions bundle (computed server-side).
public struct ManageActions: Decodable, Sendable, Hashable {
    public let canCancel: Bool?
    public let canReschedule: Bool?
    public let inviteeCancelAllowed: Bool?
    public let inviteeRescheduleAllowed: Bool?
    public let rescheduleDeadline: String?
    public let freeCancelUntil: String?
    public let refundEstimateCents: Int?
    /// What cancelling now gives back, in the server's words (business Wave C).
    public let cancelText: String?

    enum CodingKeys: String, CodingKey {
        case canCancel = "can_cancel"
        case canReschedule = "can_reschedule"
        case inviteeCancelAllowed = "invitee_cancel_allowed"
        case inviteeRescheduleAllowed = "invitee_reschedule_allowed"
        case rescheduleDeadline = "reschedule_deadline"
        case freeCancelUntil = "free_cancel_until"
        case refundEstimateCents = "refund_estimate_cents"
        case cancelText = "cancel_text"
    }
}

/// The manage-token payment bundle (present only when the booking is priced).
public struct ManagePayment: Decodable, Sendable, Hashable {
    public let amountTotal: Int?
    public let currency: String?
    public let paymentStatus: String?
    public let paidAt: String?

    enum CodingKeys: String, CodingKey {
        case amountTotal = "amount_total"
        case currency
        case paymentStatus = "payment_status"
        case paidAt = "paid_at"
    }
}

/// `GET /api/public/booking/:token` → booking + actions + payment + eventType +
/// page. The manage surface (D4).
public struct ManageBookingResponse: Decodable, Sendable, Hashable {
    public let booking: PublicBookingDTO
    public let actions: ManageActions?
    public let payment: ManagePayment?
    public let eventType: PublicEventTypeView?
    public let page: PublicPageView?
    /// What was paid and what is left (business Wave C); nil when no money is involved.
    public var money: BookingMoneyDTO?
    /// Where it happens, in the server's words: the customer's own address only for the account that booked.
    public var whereText: String?
    /// The business it is with, for the account that booked to write to.
    public var business: BookingBusinessDTO?
    /// Its link has closed (90 days after the visit): read only, for the customer who booked it.
    public var readOnly: Bool?
    /// Once it's cancelled: what comes back.
    public var cancellation: BookingCancellationDTO?
    /// A quote's visit, for the customer who booked it (decision 1): the job behind it.
    public var quoteJob: ManageQuoteJobDTO?

    private enum CodingKeys: String, CodingKey {
        case booking, actions, payment, eventType, page, money, business
        case readOnly = "read_only"
        case whereText = "where_text"
        case cancellation = "cancellation_payment"
        case quoteJob = "quote_job"
    }

    /// The host says yes to each of these, as it stood when it was booked.
    public var asksApproval: Bool {
        booking.policySnapshot?.dictValue?["requires_approval"]?.boolValue
            ?? booking.requiresApproval ?? eventType?.requiresApproval ?? false
    }
}

/// Envelope for the public reschedule / cancel / accept / decline mutations →
/// `{ booking }`.
public struct PublicBookingResponse: Decodable, Sendable, Hashable {
    public let booking: PublicBookingDTO
}

/// Body for `POST /api/public/booking/:token/reschedule`.
public struct PublicRescheduleRequest: Encodable, Sendable {
    public let startAt: String

    enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
    }

    public init(startAt: String) {
        self.startAt = startAt
    }
}

/// Body for `POST /api/public/booking/:token/cancel`.
public struct PublicCancelRequest: Encodable, Sendable {
    public var reason: String?

    public init(reason: String? = nil) {
        self.reason = reason
    }
}

/// Body for `POST /api/public/book/:slug/:eventTypeSlug/waitlist`.
public struct WaitlistJoinRequest: Encodable, Sendable {
    /// Omitted for guests. A signed-in customer never authorizes an email-only fallback.
    var accountOnly: Bool?
    public var clientRequestID: String?
    public var expectedEventTypeID: String?
    public var termsRevision: String?
    public var name: String?
    public let email: String
    public var desiredFrom: String?
    public var desiredTo: String?

    enum CodingKeys: String, CodingKey {
        case name
        case email
        case desiredFrom = "desired_from"
        case desiredTo = "desired_to"
        case accountOnly = "account_only"
        case clientRequestID = "client_request_id"
        case expectedEventTypeID = "expected_event_type_id"
        case termsRevision = "terms_revision"
    }

    public init(
        email: String,
        name: String? = nil,
        desiredFrom: String? = nil,
        desiredTo: String? = nil
    ) {
        self.email = email
        self.name = name
        self.desiredFrom = desiredFrom
        self.desiredTo = desiredTo
    }
}

/// A new request (201) and its exact replay (200) both return `{ waitlist }`.
public struct WaitlistJoinResponse: Decodable, Sendable, Hashable {
    public let waitlist: WaitlistJoinEntry

    public struct WaitlistJoinEntry: Decodable, Sendable, Hashable {
        public let id: String
        public let status: String?
    }
}

/// `quote_job` on a quote's visit (decision 1): what the job's card says of the visit, and the customer's Cancel job.
public struct ManageQuoteJobDTO: Decodable, Sendable, Hashable {
    public let quoteId: String
    public let roomId: String?
    public let visitText: String?
    public let refundDeadline: String?
    public let cancelJob: Bool
    /// "Cancel job & get refund" with a deposit held, "Cancel job" without.
    public let cancelJobText: String?
    /// "You get $96.00 back.", for the confirmation.
    public let cancelText: String?

    private enum CodingKeys: String, CodingKey {
        case quoteId = "quote_id"
        case roomId = "room_id"
        case visitText = "visit_text"
        case refundDeadline = "refund_deadline"
        case cancelJob = "cancel_job"
        case cancelJobText = "cancel_job_text"
        case cancelText = "cancel_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        quoteId = try c.decode(String.self, forKey: .quoteId)
        roomId = c.lenient(String.self, forKey: .roomId)
        visitText = c.lenient(String.self, forKey: .visitText)
        refundDeadline = c.lenient(String.self, forKey: .refundDeadline)
        cancelJob = c.lenient(Bool.self, forKey: .cancelJob) ?? false
        cancelJobText = c.lenient(String.self, forKey: .cancelJobText)
        cancelText = c.lenient(String.self, forKey: .cancelText)
    }
}

/// A refusal from `/api/quotes/*`: `{ error: sentence, code, support_url? }`.
public struct QuoteRouteRefusal: Decodable, Sendable {
    public let error: String?
    public let code: String?
    public let supportUrl: String?

    private enum CodingKeys: String, CodingKey {
        case error, code
        case supportUrl = "support_url"
    }
}
