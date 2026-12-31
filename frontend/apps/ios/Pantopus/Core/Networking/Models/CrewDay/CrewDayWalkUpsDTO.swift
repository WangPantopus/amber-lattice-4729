//
//  CrewDayWalkUpsDTO.swift
//  Pantopus
//
//  Whether homes may join on the day itself (`backend/services/crewDay/walkUp.js`): off until the crew turns it on, for one date.
//

import Foundation

struct CrewDayWalkUpsDTO: Decodable, Hashable {
    @Kept var on: Bool
    /// Kept free after each home, before one more can join.
    @Kept var spareMinutes: Int
    @Kept var canChange: Bool
    @Kept var title: String
    @Kept var text: String
    /// What the crew has to do first.
    @KeptPart var why: String?

    private enum CodingKeys: String, CodingKey {
        case on, title, text, why
        case spareMinutes = "spare_minutes"
        case canChange = "can_change"
    }
}
