//
//  CrewDayFitDTO.swift
//  Pantopus
//
//  Why each offer fits this home, and orders the home can choose (`backend/services/crewDay/reasons.js`). Every sentence and
//  every order is the server's: no crew can pay for a place, and none is recommended.
//

import Foundation

struct CrewDayFitDTO: Decodable, Hashable {
    struct Reason: Decodable, Hashable {
        @Kept var offerId: String
        /// Nothing the home said speaks against it.
        @Kept var fits: Bool
        /// Nil where nothing the home said bears on it.
        @KeptPart var text: String?

        private enum CodingKeys: String, CodingKey {
            case fits, text
            case offerId = "offer_id"
        }
    }

    struct Order: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String
        /// What it goes by.
        @Kept var text: String
        /// Every offer that still runs, once.
        @KeptList var ids: [String]

        var id: String {
            key
        }
    }

    @KeptList var reasons: [Reason]
    @KeptList var orders: [Order]
    /// That none is recommended, and what to say to see what fits.
    @Kept var text: String
}
