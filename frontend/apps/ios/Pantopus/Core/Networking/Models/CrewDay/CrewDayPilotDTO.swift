//
//  CrewDayPilotDTO.swift
//  Pantopus
//
//  What the first paid days keep to (`backend/services/crewDay/pilot.js`): which crews, work, days, hours and reach.
//

import Foundation

/// The server's own limits, so a form can say them before anybody taps. It has the last word when a day opens.
struct CrewDayPilotDTO: Decodable, Hashable {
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
    @Kept var rainDays: [Int]
    @KeptPart var rainText: String?
    @Kept var maxRadiusM: Int

    private enum CodingKeys: String, CodingKey {
        case services, days, from, to
        case isOn = "on"
        case bindsDay = "binds_day"
        case takesPart = "takes_part"
        case daysText = "days_text"
        case hoursText = "hours_text"
        case rainDays = "rain_days"
        case rainText = "rain_text"
        case maxRadiusM = "max_radius_m"
    }
}
