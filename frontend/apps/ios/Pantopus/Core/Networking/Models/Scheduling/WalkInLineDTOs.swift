//
//  WalkInLineDTOs.swift
//  Pantopus
//
//  The walk-in line of a shop at one of its places, for the team members who manage its bookings. The texts are shown as they
//  come: the line's day and clock are the place's own.
//

import Foundation

struct WalkInLineDTO: Decodable, Equatable {
    struct Place: Decodable, Equatable, Identifiable {
        let id: String
        let name: String
    }

    struct Wait: Decodable, Equatable {
        /// Nil: no time is left today.
        let minutes: Int?
        let setByShop: Bool

        private enum CodingKeys: String, CodingKey {
            case minutes
            case setByShop = "set_by_shop"
        }
    }

    /// Somebody who is being served now.
    struct Visit: Decodable, Equatable, Identifiable {
        let bookingId: String
        let host: String?
        let name: String
        let sinceText: String

        var id: String {
            bookingId
        }

        private enum CodingKeys: String, CodingKey {
            case host, name
            case bookingId = "booking_id"
            case sinceText = "since_text"
        }
    }

    struct Person: Decodable, Equatable, Identifiable {
        let id: String
        /// Where they stand; sent back with "Skip".
        let lineAt: String
        let number: Int
        let name: String
        let service: String?
        let joinedText: String
        /// "here"; a word this app doesn't know shows nothing.
        let state: String?

        private enum CodingKeys: String, CodingKey {
            case id, number, name, service, state
            case lineAt = "line_at"
            case joinedText = "joined_text"
        }
    }

    /// A service somebody can wait for here.
    struct Service: Decodable, Equatable, Identifiable {
        let id: String
        let name: String
        let minutes: Int
    }

    let place: Place
    let places: [Place]
    let dayText: String
    let nowText: String
    let open: Bool
    let waiting: Int
    /// "3 waiting, about 25 min"
    let headline: String
    let wait: Wait
    let with: [Visit]
    let people: [Person]
    let services: [Service]

    private enum CodingKeys: String, CodingKey {
        case place, places, open, waiting, headline, wait, with, people, services
        case dayText = "day_text"
        case nowText = "now_text"
    }
}

/// Somebody who came in: a first name, and what they came for.
struct AddToLineRequest: Encodable {
    let name: String
    let serviceId: String
    let placeId: String

    private enum CodingKeys: String, CodingKey {
        case name
        case serviceId = "event_type_id"
        case placeId = "location_id"
    }
}

/// `seen`: where they stood on the screen, so that two presses don't send them back twice.
struct SkipInLineRequest: Encodable {
    let seen: String
}

/// Today's settings of one place: open or closed, or the wait.
struct LineSettingsRequest: Encodable {
    enum Change {
        case open(Bool)
        /// Nil: the wait is worked out again.
        case wait(Int?)
    }

    let placeId: String
    let change: Change

    private enum CodingKeys: String, CodingKey {
        case open
        case placeId = "location_id"
        case wait = "wait_min"
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(placeId, forKey: .placeId)
        switch change {
        case let .open(isOpen): try fields.encode(isOpen, forKey: .open)
        // Null is said: left out, the wait would stay.
        case let .wait(minutes): try fields.encode(minutes, forKey: .wait)
        }
    }
}

struct NoLineFields: Encodable {}
