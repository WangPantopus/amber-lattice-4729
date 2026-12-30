//
//  CrewDayCompareDTOs.swift
//  Pantopus
//
//  The same work by itself or with the street (`backend/services/crewDay/compare.js`), and whether the discount is worth it to
//  the crew (`worthIt.js`). Every sum and sentence is the server's; where it says nothing, nothing is shown.
//

import Foundation

/// Both totals in one line, beside a price a home can still take.
struct CrewDayCompareDTO: Decodable, Hashable {
    @Kept var text: String
}

/// The way to the same work without the street. Neither kind books anything by a tap.
struct CrewDayByItselfDTO: Decodable, Hashable {
    /// `book` (the crew's own booking page) or `ask` (a message to it).
    @Kept var kind: String
    @Kept var label: String
    @Kept var text: String
    @KeptPart var path: String?
    /// What a message to the crew begins with. The person sends it.
    @Kept var words: String
    @Kept var businessUserId: String

    private enum CodingKeys: String, CodingKey {
        case kind, label, text, path, words
        case businessUserId = "business_user_id"
    }
}

/// For whoever sees money at the crew: where the comparison of one price stands.
struct CrewDayUsualDTO: Decodable, Hashable {
    /// `shown`, `tax_added`, `confirm`, `changed`, `not_lower`, `not_fixed`, `gone`, `tax` or `look`.
    @Kept var state: String
    @Kept var text: String
    /// `inside`, `added` or `none`; nil while it isn't said.
    @KeptPart var tax: String?
    @Kept var itemId: String

    /// The crew's word stands, whether or not homes can compare yet.
    var stands: Bool {
        ["shown", "tax_added"].contains(state)
    }

    private enum CodingKeys: String, CodingKey {
        case state, text, tax
        case itemId = "item_id"
    }
}

/// What the crew says of one trip, if it likes: driving there and back, and setting up.
struct CrewDayTrip: Codable, Hashable {
    var driveMinutes: Int?
    var setupMinutes: Int?

    var isEmpty: Bool {
        driveMinutes == nil && setupMinutes == nil
    }

    private enum CodingKeys: String, CodingKey {
        case driveMinutes = "drive_minutes"
        case setupMinutes = "setup_minutes"
    }
}

/// `POST /business/:id/worth`: what a home and an hour leave the crew, by itself and on this trip.
struct CrewDayWorthItDTO: Decodable, Hashable {
    struct Way: Decodable, Hashable {
        /// `by_itself`, `route_before` or `route_after`.
        @Kept var key: String
        @Kept var homeCents: Int
        /// Nil when it can't be known.
        @KeptPart var hourCents: Int?
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case key, text
            case homeCents = "home_cents"
            case hourCents = "hour_cents"
        }
    }

    struct Verdict: Decodable, Hashable {
        /// `better`, `worse` or `unknown`.
        @Kept var key: String
        @Kept var title: String
        @Kept var text: String
    }

    struct Price: Decodable, Hashable {
        @Kept var label: String
        @KeptList var ways: [Way]
        let verdict: Verdict
        /// What would turn it round. Only the crew does any of it.
        @KeptList var change: [String]
    }

    @KeptList var prices: [Price]
    @Kept var homesText: String
    @KeptList var counted: [String]
    @KeptList var missing: [String]
    @Kept var text: String

    private enum CodingKeys: String, CodingKey {
        case prices, counted, missing, text
        case homesText = "homes_text"
    }
}
