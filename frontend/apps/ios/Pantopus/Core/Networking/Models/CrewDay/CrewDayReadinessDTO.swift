//
//  CrewDayReadinessDTO.swift
//  Pantopus
//
//  What a crew still needs before it can open a day or send an offer (`backend/services/crewDay/store.js`).
//

import Foundation

extension CrewDayListDTO {
    struct Readiness: Decodable, Hashable {
        @Kept var ready: Bool
        /// `publish_page`, `set_up_payouts`.
        @Kept var missing: [String]
        @KeptPart var documentsVerified: Bool?
        /// Whether this crew may send offers, and what is still missing for it.
        @KeptPart var canOffer: Bool?
        @KeptPart var offerText: String?

        private enum CodingKeys: String, CodingKey {
            case ready, missing
            case canOffer = "can_offer"
            case offerText = "offer_text"
            case documentsVerified = "documents_verified"
        }
    }
}
