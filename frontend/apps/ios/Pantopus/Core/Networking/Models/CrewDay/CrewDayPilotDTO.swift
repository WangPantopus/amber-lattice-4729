//
//  CrewDayPilotDTO.swift
//  Pantopus
//
//  What the first paid days keep to (`backend/services/crewDay/pilot.js`): which crews, work, days, hours and reach.
//

import Foundation

/// The server's own limits, so a form can say them before anybody taps. It has the last word when a day opens.
struct CrewDayPilotDTO: Decodable, Hashable {
    /// The hours for a stretch of dates; open at an end where none is named.
    struct Hours: Decodable, Hashable {
        @KeptPart var first: String?
        @KeptPart var last: String?
        @Kept var from: String
        @Kept var to: String
        @Kept var text: String
    }

    /// What the next day has to look like before it may open, in the server's words. Only a server that asks for it sends one.
    struct NextRoute: Decodable, Hashable {
        /// False: none may open yet. A draft can be saved.
        @Kept var isOpen: Bool
        @KeptPart var text: String?
        /// `guaranteed` or `conditional`.
        @KeptPart var commitment: String?
        @KeptPart var capacity: Int?
        @KeptPart var minHomes: Int?

        private enum CodingKeys: String, CodingKey {
            case text, commitment, capacity
            case isOpen = "open"
            case minHomes = "min_homes"
        }
    }

    @Kept var isOn: Bool
    /// Whether they hold for the dates of the day this came with. One opened before them keeps its own rule; nil where nobody says.
    @KeptPart var bindsDay: Bool?
    /// This crew opens paid days in it. Any other only drafts and answers.
    @Kept var takesPart: Bool
    /// Kinds of work by their key. None named: any.
    @Kept var services: [String]
    /// Monday is 1.
    @Kept var days: [Int]
    @Kept var daysText: String
    /// "10:00".
    @Kept var from: String
    @Kept var to: String
    @Kept var hoursText: String
    /// By date. Empty from a server whose hours are always the same.
    @KeptList var hours: [Hours]
    @Kept var rainDays: [Int]
    @KeptPart var rainText: String?
    @Kept var maxRadiusM: Int
    @KeptPart var nextRoute: NextRoute?

    private enum CodingKeys: String, CodingKey {
        case services, days, from, to, hours
        case isOn = "on"
        case bindsDay = "binds_day"
        case takesPart = "takes_part"
        case daysText = "days_text"
        case hoursText = "hours_text"
        case rainDays = "rain_days"
        case rainText = "rain_text"
        case maxRadiusM = "max_radius_m"
        case nextRoute = "next_route"
    }

    /// No weekday is left out: the pilot's own limits have ended.
    var takesAnyDay: Bool {
        Set(days).count == 7
    }

    /// The hours of a date, "2027-02-15"; the usual ones where nothing more is said.
    func hours(on date: String) -> Hours {
        hours.covering(date) ?? Hours(first: nil, last: nil, from: from, to: to, text: hoursText)
    }
}

extension [CrewDayPilotDTO.Hours] {
    /// The stretch a date lies in, "2027-02-15".
    func covering(_ date: String) -> CrewDayPilotDTO.Hours? {
        first { ($0.first ?? "") <= date && date <= ($0.last ?? "9999") }
    }
}
