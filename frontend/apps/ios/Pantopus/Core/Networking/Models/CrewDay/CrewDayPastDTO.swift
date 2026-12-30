//
//  CrewDayPastDTO.swift
//  Pantopus
//
//  Homes a crew worked for that said they want to hear when it is back (`backend/services/crewDay/hearAgain.js`): a street, the
//  work and a date, never a name or an address.
//

import Foundation

struct CrewDayPastDTO: Decodable, Hashable {
    struct Home: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var streetText: String
        @Kept var serviceText: String
        @Kept var lastText: String

        private enum CodingKeys: String, CodingKey {
            case id
            case streetText = "street_text"
            case serviceText = "service_text"
            case lastText = "last_text"
        }
    }

    @KeptList var homes: [Home]
    @KeptPart var emptyTitle: String?
    @KeptPart var emptyText: String?

    private enum CodingKeys: String, CodingKey {
        case homes
        case emptyTitle = "empty_title"
        case emptyText = "empty_text"
    }
}

/// The household's side of it: its yes to this crew alone, which it can take back any time.
struct CrewDayHearAgainDTO: Decodable, Hashable {
    @Kept var on: Bool
    @Kept var title: String
    @Kept var text: String
}
