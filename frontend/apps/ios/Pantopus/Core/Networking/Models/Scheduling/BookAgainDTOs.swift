//
//  BookAgainDTOs.swift
//  Pantopus
//
//  A business books someone in again: what the form takes from their earlier booking, and the Pantopus account the new
//  one would keep.
//

import Foundation

/// `GET /bookings/:id`, as far as the form that books them in again needs it.
struct EarlierBookingResponse: Decodable {
    let booking: EarlierBooking
}

struct EarlierBooking: Decodable, Equatable {
    let id: String
    let eventTypeId: String?
    let inviteeName: String?
    let inviteeEmail: String?
    let inviteePhone: String?
    let locationMode: String?
    let locationDetail: String?

    enum CodingKeys: String, CodingKey {
        case id
        case eventTypeId = "event_type_id"
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteePhone = "invitee_phone"
        case locationMode = "location_mode"
        case locationDetail = "location_detail"
    }

    /// Where it was done, when that was at the customer's.
    var customerAddress: String? {
        locationMode == "ask" ? locationDetail : nil
    }
}

/// `POST /bookings/rebook-account`: the form as it stands.
struct RebookAccountRequest: Encodable {
    let fromBookingId: String
    let inviteeName: String
    let inviteeEmail: String
    let inviteePhone: String

    enum CodingKeys: String, CodingKey {
        case fromBookingId = "from_booking_id"
        case inviteeName = "invitee_name"
        case inviteeEmail = "invitee_email"
        case inviteePhone = "invitee_phone"
    }
}

/// "Linked to Priya's Pantopus account", in the server's words; nil when the booking would keep none.
struct RebookAccountResponse: Decodable {
    let text: String?
}

/// A booking made by hand, with the earlier one it books again.
struct BookAgainRequest: Encodable {
    let booking: CreateBookingRequest
    let fromBookingId: String

    enum CodingKeys: String, CodingKey {
        case fromBookingId = "from_booking_id"
    }

    func encode(to encoder: any Encoder) throws {
        try booking.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(fromBookingId, forKey: .fromBookingId)
    }
}
