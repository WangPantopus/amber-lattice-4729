//
//  BookingDTOs.swift
//  Pantopus
//
//  DTOs for the host bookings surface + lifecycle — route
//  `/api/scheduling/bookings*`. See `reference/calendarly-backend-api.md`.
//

import Foundation

/// A booking row (host view). Resource bookings have `event_type_id = null`.
public struct BookingDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ownerType: String?
    public let ownerId: String?
    public let eventTypeId: String?
    /// `pending` | `confirmed` | `cancelled` | `declined` | `completed` | `no_show`.
    public let status: String
    public let startAt: String?
    public let endAt: String?
    public let inviteeName: String?
    public let inviteeEmail: String?
    public var inviteePhone: String?
    public let inviteeUserId: String?
    public let inviteeTimezone: String?
    public let hostUserId: String?
    public let paymentId: String?
    public let packageCreditId: String?
    public let intakeAnswers: JSONValue?
    public let noShowFeeApplied: Bool?
    public let refundIssued: Bool?
    public let previousStartAt: String?
    public let cancelReason: String?
    public let createdVia: String?
    public let createdAt: String?
    public let updatedAt: String?
    /// `GET /my-bookings` only: the booking page's slug while it is live, for "Book again".
    public let pageSlug: String?
    /// A business's booking (Wave C): the service, the business and the place, each only when the server says.
    public var serviceName: String?
    public var withName: String?
    public var whereText: String?
    /// What was paid and what is left, for a business's booking.
    public var money: BookingMoneyDTO?
    /// In the answer to a cancel: how giving its money back stands.
    public var cancellation: BookingCancellationDTO?
    /// `GET /my-bookings` only: another time the business suggested (`booking_new_time`).
    public var newTime: BookingNewTimeDTO?
    /// On a business's list, for whoever runs its bookings: the last new time asked about.
    public var asked: AskedNewTimeDTO?

    enum CodingKeys: String, CodingKey {
        case id
        case cancellation = "cancellation_payment"
        case newTime = "new_time"
        case serviceName = "service_name"
        case withName = "with_name"
        case whereText = "where_text"
        case money, asked
        case ownerType = "owner_type"
        case ownerId = "owner_id"
        case eventTypeId = "event_type_id"
        case status
        case startAt = "start_at"
        case endAt = "end_at"
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteePhone = "invitee_phone"
        case inviteeUserId = "invitee_user_id"
        case inviteeTimezone = "invitee_timezone"
        case hostUserId = "host_user_id"
        case paymentId = "payment_id"
        case packageCreditId = "package_credit_id"
        case intakeAnswers = "intake_answers"
        case noShowFeeApplied = "no_show_fee_applied"
        case refundIssued = "refund_issued"
        case previousStartAt = "previous_start_at"
        case cancelReason = "cancel_reason"
        case createdVia = "created_via"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case pageSlug = "page_slug"
    }
}

/// A booking attendee row (per-user RSVP within a booking).
public struct BookingAttendeeDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String?
    public let bookingId: String?
    public let userId: String?
    public let email: String?
    public let name: String?
    /// `going` | `maybe` | `declined` | `pending`.
    public let rsvpStatus: String?
    public let updatedAt: String?

    enum CodingKeys: String, CodingKey {
        case id
        case bookingId = "booking_id"
        case userId = "user_id"
        case email
        case name
        case rsvpStatus = "rsvp_status"
        case updatedAt = "updated_at"
    }
}

/// Minimal event-type metadata returned in booking detail.
public struct BookingEventTypeMetaDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let locationMode: String?
    /// How many it seats; more than one keeps a roster and a waitlist.
    public var seatCap: Int?

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case locationMode = "location_mode"
        case seatCap = "seat_cap"
    }
}

/// `GET /bookings` → `{ bookings }`.
public struct BookingsResponse: Decodable, Sendable, Hashable {
    public let bookings: [BookingDTO]
}

/// `GET /bookings/:id` → booking + attendees + minimal event type.
public struct BookingDetailResponse: Decodable, Sendable, Hashable {
    public let booking: BookingDTO
    public let attendees: [BookingAttendeeDTO]?
    public let eventType: BookingEventTypeMetaDTO?
    public var participant: BookingParticipantDTO?
    /// What was paid and what is left, and what this person may do (business Wave C).
    public var money: BookingMoneyDTO?
    public var actions: BookingHostActionsDTO?
    /// For someone who runs the business's bookings (`bookings.manage`): who it is with now, nil when that is nobody
    /// on the team.
    public var assignedMember: BookingTeamPersonDTO?
    /// For the same reader: who it can be given to, in order, never the person it is with. Reassign's picker. Absent
    /// for anyone else.
    public var reassignCandidates: [BookingTeamPersonDTO]?
    public var payLink: BookingPayLinkDTO?
    /// What cancelling gives back, in the server's words ("Priya gets $60.00 back.").
    public var cancelText: String?
    /// Where it happens, in the server's words.
    public var whereText: String?
    /// "Room 2 and Chair 1": what a business's booking holds, for its own team.
    public var reservedText: String?
    /// A business's cancelled or declined booking that took a payment: how giving it back stands now, with the
    /// business's sentence (`business_message`) and whether Try again is offered.
    public var cancellationPayment: BookingCancellationDTO?
    /// A quote's visit (decision 1): its quote, and what Cancel offers (unschedule it, or cancel the job).
    public var quoteVisit: QuoteVisitDTO?

    private enum CodingKeys: String, CodingKey {
        case booking, attendees, eventType, participant, money, actions
        case assignedMember = "assigned_member"
        case reassignCandidates = "reassign_candidates"
        case payLink = "pay_link"
        case whereText = "where_text", reservedText = "reserved_text"
        case cancelText = "cancel_text", cancellationPayment = "cancellation_payment"
        case quoteVisit = "quote_visit"
    }
}

/// Someone on a business's team as the business sees them in its chats.
public struct BookingTeamPersonDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String?
    public let avatarUrl: String?

    private enum CodingKeys: String, CodingKey {
        case id, name
        case avatarUrl = "avatar_url"
    }
}

/// A signed-in participant's own capability, separate from the full owner response.
public struct BookingParticipantDTO: Decodable, Sendable, Hashable {
    public let role: String
    public let rsvpStatus: String?
    public let isRequired: Bool?

    enum CodingKeys: String, CodingKey {
        case role
        case rsvpStatus = "rsvp_status"
        case isRequired = "is_required"
    }
}

/// Envelope for the single-booking mutations (approve / decline / cancel /
/// reschedule / reassign / no-show / propose-reschedule / create) → `{ booking }`.
public struct BookingResponse: Decodable, Sendable, Hashable {
    public let booking: BookingDTO
    public let attendees: [BookingAttendeeDTO]?

    enum CodingKeys: String, CodingKey {
        case booking
        case attendees
    }
}

/// The server can save some visits and decline others in the same response.
public struct RecurringBookingsResponse: Decodable, Sendable, Hashable {
    public struct Failure: Decodable, Sendable, Hashable {
        public let start: String
        public let error: String
    }

    public let created: [BookingDTO]
    public let failed: [Failure]
}

/// `POST /bookings/:id/apply-credit` → `{ ok, remaining }`.
public struct ApplyCreditResponse: Decodable, Sendable, Hashable {
    public let ok: Bool
    public let remaining: Int?
}

/// `POST /bookings/:id/rsvp` → `{ attendee }`.
public struct BookingRsvpResponse: Decodable, Sendable, Hashable {
    public let attendee: BookingAttendeeDTO
}

// MARK: - Request bodies

/// Body for `POST /bookings` (manual host booking). Owner fields spliced in by
/// the endpoint builder via `OwnerScopedBody`.
public struct CreateBookingRequest: Encodable, Sendable {
    public let eventTypeId: String
    public let startAt: String
    public var durationMin: Int?
    public var inviteeName: String?
    public var inviteeEmail: String?
    public var inviteePhone: String?
    public var inviteeTimezone: String?
    public var intakeAnswers: JSONValue?
    /// The customer's, for a service done at theirs.
    public var address: String?

    enum CodingKeys: String, CodingKey {
        case eventTypeId = "event_type_id"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteePhone = "invitee_phone"
        case inviteeTimezone = "invitee_timezone"
        case intakeAnswers = "intake_answers"
        case address
    }

    public init(
        eventTypeId: String,
        startAt: String,
        durationMin: Int? = nil,
        inviteeName: String? = nil,
        inviteeEmail: String? = nil,
        inviteePhone: String? = nil,
        inviteeTimezone: String? = nil,
        intakeAnswers: JSONValue? = nil,
        address: String? = nil
    ) {
        self.address = address
        self.eventTypeId = eventTypeId
        self.startAt = startAt
        self.durationMin = durationMin
        self.inviteeName = inviteeName
        self.inviteeEmail = inviteeEmail
        self.inviteePhone = inviteePhone
        self.inviteeTimezone = inviteeTimezone
        self.intakeAnswers = intakeAnswers
    }
}

/// Body for `POST /bookings/recurring`. Owner fields spliced in by the builder.
public struct RecurringBookingRequest: Encodable, Sendable {
    /// Retries of this request must keep the same seat reservation.
    public let clientRequestId = UUID().uuidString
    public let eventTypeId: String
    /// 1–52 ISO session start times.
    public let sessions: [String]
    public var inviteeName: String?
    public var inviteeEmail: String?
    public var inviteeTimezone: String?

    enum CodingKeys: String, CodingKey {
        case clientRequestId = "client_request_id"
        case eventTypeId = "event_type_id"
        case sessions
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteeTimezone = "invitee_timezone"
    }

    public init(
        eventTypeId: String,
        sessions: [String],
        inviteeName: String? = nil,
        inviteeEmail: String? = nil,
        inviteeTimezone: String? = nil
    ) {
        self.eventTypeId = eventTypeId
        self.sessions = sessions
        self.inviteeName = inviteeName
        self.inviteeEmail = inviteeEmail
        self.inviteeTimezone = inviteeTimezone
    }
}

/// Body for `POST /bookings/:id/decline` and `…/cancel`.
public struct BookingReasonRequest: Encodable, Sendable {
    public var reason: String?
    /// Cancel on a quote's visit: `unschedule` (the job stays on) or `cancel_job`. Left out everywhere else.
    public var intent: String?
    public var reviewed: ReviewedBooking?

    public init(reason: String? = nil, intent: String? = nil, reviewed: ReviewedBooking? = nil) {
        self.reason = reason
        self.intent = intent
        self.reviewed = reviewed
    }
}

/// `quote_visit` on a business's booking that is a quote's visit (decision 1).
public struct QuoteVisitDTO: Decodable, Sendable, Hashable {
    public let quoteId: String
    public let roomId: String?
    /// What Cancel offers, while it is offered; empty otherwise.
    public let cancelChoices: [QuoteVisitChoiceDTO]

    private enum CodingKeys: String, CodingKey {
        case quoteId = "quote_id"
        case roomId = "room_id"
        case cancelChoices = "cancel_choices"
    }

    public init(quoteId: String, roomId: String?, cancelChoices: [QuoteVisitChoiceDTO]) {
        self.quoteId = quoteId
        self.roomId = roomId
        self.cancelChoices = cancelChoices
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        quoteId = try c.decode(String.self, forKey: .quoteId)
        roomId = c.lenient(String.self, forKey: .roomId)
        cancelChoices = c.lenient([QuoteVisitChoiceDTO].self, forKey: .cancelChoices) ?? []
    }
}

/// One of Cancel's two choices on a quote's visit, in the server's words.
public struct QuoteVisitChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    /// `unschedule` · `cancel_job`; sent back as `intent`.
    public let key: String
    public let label: String
    public let detail: String?
    public let available: Bool
    /// Why it is off, when it is.
    public let whyNot: String?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, detail, available
        case whyNot = "why_not"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        detail = c.lenient(String.self, forKey: .detail)
        available = c.lenient(Bool.self, forKey: .available) ?? false
        whyNot = c.lenient(String.self, forKey: .whyNot)
    }
}

/// `POST /bookings/:id/cancel` on a quote's visit → `{ booking, quote_card }`: only the card's words are read here.
public struct QuoteVisitCancelResponse: Decodable, Sendable {
    public let quoteCard: QuoteVisitCardWords?

    private enum CodingKeys: String, CodingKey {
        case quoteCard = "quote_card"
    }
}

/// What the business's quote card says after its visit was unscheduled or its job cancelled.
public struct QuoteVisitCardWords: Decodable, Sendable, Hashable {
    public let label: String?
    public let visitText: String?

    private enum CodingKeys: String, CodingKey {
        case label
        case visitText = "visit_text"
    }
}

/// A refusal's body on a quote's visit: the sentence, and what the choices are now or where support is.
public struct QuoteVisitRefusalBody: Decodable, Sendable {
    public let error: String?
    public let message: String?
    public let cancelChoices: [QuoteVisitChoiceDTO]?
    public let supportUrl: String?

    private enum CodingKeys: String, CodingKey {
        case error, message
        case cancelChoices = "cancel_choices"
        case supportUrl = "support_url"
    }
}

/// Body for `POST /bookings/:id/reschedule`.
public struct RescheduleBookingRequest: Encodable, Sendable {
    public let startAt: String
    public var hostUserId: String?
    public var reason: String?
    public var reviewed: ReviewedBooking?

    enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case hostUserId = "host_user_id"
        case reason, reviewed
    }

    public init(startAt: String, hostUserId: String? = nil, reason: String? = nil, reviewed: ReviewedBooking? = nil) {
        self.startAt = startAt
        self.hostUserId = hostUserId
        self.reason = reason
        self.reviewed = reviewed
    }
}

/// Body for `POST /bookings/:id/propose-reschedule`.
public struct ProposeRescheduleRequest: Encodable, Sendable {
    public let startAt: String
    public var hostUserId: String?

    enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case hostUserId = "host_user_id"
    }

    public init(startAt: String, hostUserId: String? = nil) {
        self.startAt = startAt
        self.hostUserId = hostUserId
    }
}

/// Body for `POST /bookings/:id/reassign`.
public struct ReassignBookingRequest: Encodable, Sendable {
    public let hostUserId: String
    public var reason: String?
    public var reviewed: ReviewedBooking?

    enum CodingKeys: String, CodingKey {
        case hostUserId = "host_user_id"
        case reason, reviewed
    }

    public init(hostUserId: String, reason: String? = nil, reviewed: ReviewedBooking? = nil) {
        self.hostUserId = hostUserId
        self.reason = reason
        self.reviewed = reviewed
    }
}

/// Body for `POST /bookings/:id/nudge`.
public struct NudgeRequest: Encodable, Sendable {
    public var message: String?

    public init(message: String? = nil) {
        self.message = message
    }
}

/// Body for `POST /bookings/:id/rsvp`.
public struct BookingRsvpRequest: Encodable, Sendable {
    /// `going` | `maybe` | `declined` | `pending`.
    public let status: String

    public init(status: String) {
        self.status = status
    }
}

/// Body for `POST /bookings/:id/apply-credit`.
public struct ApplyCreditRequest: Encodable, Sendable {
    public let creditId: String

    enum CodingKeys: String, CodingKey {
        case creditId = "credit_id"
    }

    public init(creditId: String) {
        self.creditId = creditId
    }
}
