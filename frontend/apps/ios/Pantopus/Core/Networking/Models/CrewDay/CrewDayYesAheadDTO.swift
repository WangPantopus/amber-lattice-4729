//
//  CrewDayYesAheadDTO.swift
//  Pantopus
//
//  A crew's yes to its own offer before the homes are there (`backend/services/crewDay/yesAhead.js`). Only its owners and editors
//  get it, and only while that part is on: without it the offer's page is as it always was.
//

import Foundation

struct CrewDayYesAheadDTO: Decodable, Hashable {
    struct Given: Decodable, Hashable {
        @Kept var byName: String
        @Kept var atText: String
        @Kept var mostHomes: Int
        /// False once the offer or its street changed: this yes doesn't count any more, and the crew is asked.
        @Kept var stands: Bool

        private enum CodingKeys: String, CodingKey {
            case stands
            case byName = "by_name"
            case atText = "at_text"
            case mostHomes = "most_homes"
        }
    }

    struct Can: Decodable, Hashable {
        @Kept var say: Bool
        @Kept var takeBack: Bool

        private enum CodingKeys: String, CodingKey {
            case say
            case takeBack = "take_back"
        }
    }

    /// Goes back as it is. It is another one once anything of the offer or its street changes.
    @Kept var version: String
    @Kept var leastHomes: Int
    @Kept var mostHomes: Int
    @KeptPart var given: Given?
    /// What this yes does, or that it doesn't count any more: the server's own sentence.
    @Kept var text: String
    @KeptPart var can: Can?

    private enum CodingKeys: String, CodingKey {
        case version, given, text, can
        case leastHomes = "least_homes"
        case mostHomes = "most_homes"
    }
}

struct CrewDayYesAheadBody: Encodable {
    let version: String
    let mostHomes: Int

    private enum CodingKeys: String, CodingKey {
        case version
        case mostHomes = "most_homes"
    }
}
