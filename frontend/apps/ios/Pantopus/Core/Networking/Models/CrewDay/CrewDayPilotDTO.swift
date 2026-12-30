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

    private enum CodingKeys: String, CodingKey {
        case isOn = "on"
        case bindsDay = "binds_day"
    }
}
