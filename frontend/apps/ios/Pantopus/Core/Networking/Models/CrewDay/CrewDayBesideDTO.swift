//
//  CrewDayBesideDTO.swift
//  Pantopus
//
//  A street's running offers side by side, as this home reads them (`backend/services/crewDay/beside.js`): what differs, and once
//  what is the same. The order and every sentence are the server's; none of the offers is called the best.
//

import Foundation

struct CrewDayBesideDTO: Decodable, Hashable {
    struct Offer: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
    }

    struct Value: Decodable, Hashable {
        @Kept var offerId: String
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case text
            case offerId = "offer_id"
        }
    }

    struct Difference: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String
        @KeptList var values: [Value]

        var id: String {
            key
        }

        func text(of offer: Offer) -> String {
            values.first { $0.offerId == offer.id }?.text ?? "Not said"
        }
    }

    struct Same: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String
        @Kept var text: String

        var id: String {
            key
        }
    }

    @Kept var text: String
    @KeptList var offers: [Offer]
    @KeptList var differs: [Difference]
    @KeptList var same: [Same]
    /// That the crews' lists are in their own words.
    @KeptPart var wordsText: String?

    private enum CodingKeys: String, CodingKey {
        case text, offers, differs, same
        case wordsText = "words_text"
    }
}
