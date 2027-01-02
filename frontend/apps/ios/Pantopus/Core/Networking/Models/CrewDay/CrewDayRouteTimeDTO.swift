//
//  CrewDayRouteTimeDTO.swift
//  Pantopus
//
//  How the hours of a route are used, by the crew's own minutes for a home (`backend/services/crewDay/dayTime.js`). It is the
//  crew's estimate, for the crew alone: no household reads it.
//

import Foundation

struct CrewDayRouteTimeDTO: Decodable, Hashable {
    struct Span: Decodable, Hashable {
        /// `stop`, `busy` (another job of the crew) or `free`.
        @Kept var kind: String
        /// "Stop 1"; none on free time.
        @KeptPart var label: String?
        @Kept var minutes: Int
        @Kept var fromText: String

        private enum CodingKeys: String, CodingKey {
            case kind, label, minutes
            case fromText = "from_text"
        }
    }

    @Kept var fromText: String
    @Kept var toText: String
    @Kept var totalMinutes: Int
    /// In order, adding up to the whole.
    @KeptList var spans: [Span]
    @Kept var freeText: String
    /// In place of the free time where the homes left don't fit any more.
    @KeptPart var shortText: String?
    /// Nil where how many cards hold isn't said.
    @KeptPart var cardsText: String?
    @KeptPart var newHomesText: String?
    @KeptPart var note: String?

    private enum CodingKeys: String, CodingKey {
        case spans, note
        case fromText = "from_text"
        case toText = "to_text"
        case totalMinutes = "total_minutes"
        case freeText = "free_text"
        case shortText = "short_text"
        case cardsText = "cards_text"
        case newHomesText = "new_homes_text"
    }
}

extension CrewDayDetailDTO {
    struct Route: Decodable, Hashable, Identifiable {
        @Kept var date: String
        @Kept var dateText: String
        @KeptList var stops: [CrewDayHomeDTO]
        /// The homes that aren't on it yet, never why. An older server has them in `off_route` alone, a newer one in both.
        @KeptPart private var notOnRoute: [CrewDayHomeDTO]?
        @KeptList private var listedOff: [CrewDayHomeDTO]
        @Kept var done: Int
        @Kept var total: Int
        /// None on a day that doesn't say how long a home takes.
        @KeptPart var time: CrewDayRouteTimeDTO?

        var id: String {
            date
        }

        var offRoute: [CrewDayHomeDTO] {
            notOnRoute ?? listedOff
        }

        private enum CodingKeys: String, CodingKey {
            case date, stops, done, total, time
            case dateText = "date_text"
            case notOnRoute = "not_on_route"
            case listedOff = "off_route"
        }
    }
}
