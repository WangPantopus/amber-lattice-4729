//
//  WaitlistDTOs.swift
//  Pantopus
//
//  DTOs for host waitlist management — routes
//  `/api/scheduling/event-types/:id/waitlist` (list) and `/api/scheduling/
//  waitlist/:id/opening` and `/waitlist/:id/promote`. The public join surface lives in PublicBookingDTOs.
//  See `reference/calendarly-backend-api.md`.
//

import Foundation

/// Signed-in customers see only their own requests. Unpublished names stay absent.
struct MyWaitlistResponse: Decodable {
    let waitlist: [Entry]

    struct Provider: Decodable, Hashable {
        let name: String?
        let minutes: Int?

        enum CodingKeys: String, CodingKey {
            case name
            case minutes = "duration_min"
        }
    }

    struct Entry: Decodable, Identifiable, Hashable {
        let id: String
        let serviceName: String?
        let businessName: String?
        let provider: Provider?
        let desiredFrom: String?
        let desiredTo: String?
        let createdAt: String

        enum CodingKeys: String, CodingKey {
            case id
            case serviceName = "service_name"
            case businessName = "business_name"
            case provider = "provider_request"
            case desiredFrom = "desired_from"
            case desiredTo = "desired_to"
            case createdAt = "created_at"
        }
    }
}

struct WaitlistLeaveResponse: Decodable {
    let waitlist: Receipt

    struct Receipt: Decodable {
        let id: String
        let status: String
    }
}

/// A waitlist entry for an event type.
public struct WaitlistEntryDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let eventTypeId: String?
    public let inviteeName: String?
    public let inviteeEmail: String?
    public let inviteeUserId: String?
    /// `waiting` | `promoted`.
    public let status: String?
    public let createdAt: String?
    public let desiredFrom: String?
    public let desiredTo: String?

    enum CodingKeys: String, CodingKey {
        case id
        case eventTypeId = "event_type_id"
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteeUserId = "invitee_user_id"
        case status
        case createdAt = "created_at"
        case desiredFrom = "desired_from"
        case desiredTo = "desired_to"
    }
}

/// A request for one provider uses the signed-in account and never includes contact fields.
struct ProviderWaitlistRequest: Encodable {
    let actorID: String
    let serviceID: String
    let providerID: String
    let minutes: Int
    let revision: String
    let from: String
    let to: String
    let requestID: String

    enum CodingKeys: String, CodingKey {
        case actorID = "expected_actor_id"
        case serviceID = "expected_event_type_id"
        case providerID = "requested_host_id"
        case minutes = "duration_min"
        case revision = "terms_revision"
        case from = "desired_from"
        case to = "desired_to"
        case requestID = "client_request_id"
    }
}

/// `GET /event-types/:id/waitlist` → `{ waitlist }`.
public struct WaitlistResponse: Decodable, Sendable, Hashable {
    public let waitlist: [WaitlistEntryDTO]
}

/// Send exactly the opening that the host checked, including the original ISO timestamps.
public struct WaitlistOpeningResponse: Codable, Sendable {
    public let opening: Opening
    public let requestedHostName: String?

    enum CodingKeys: String, CodingKey {
        case opening
        case requestedHostName = "requested_host_name"
    }

    public struct Opening: Codable, Sendable {
        public let eventTypeId: String
        public let assignmentMode: String?
        public let requestedHostId: String?
        public let openingReviewId: String?
        public let startAt: String
        public let endAt: String
        public let priceCents: Int
        public let currency: String
        public let timezone: String
        public let serviceName: String

        enum CodingKeys: String, CodingKey {
            case eventTypeId = "event_type_id"
            case assignmentMode = "assignment_mode"
            case requestedHostId = "requested_host_id"
            case openingReviewId = "opening_review_id"
            case startAt = "start_at"
            case endAt = "end_at"
            case priceCents = "price_cents"
            case currency, timezone
            case serviceName = "service_name"
        }
    }
}

/// Only the signed-in recipient can recover the private window behind a public opening.
struct WaitlistOfferQuery: Encodable, Hashable {
    let actorID: String
    let serviceID: String
    let providerID: String
    let start: String
    let minutes: Int
    let revision: String

    enum CodingKeys: String, CodingKey {
        case actorID = "expected_actor_id"
        case serviceID = "event_type_id"
        case providerID = "requested_host_id"
        case start = "start_at"
        case minutes = "duration_min"
        case revision = "terms_revision"
    }
}

struct WaitlistOfferReceipt: Decodable {
    let waiting: Bool
    let desiredFrom: String
    let desiredTo: String

    enum CodingKeys: String, CodingKey {
        case waiting
        case desiredFrom = "desired_from"
        case desiredTo = "desired_to"
    }
}
