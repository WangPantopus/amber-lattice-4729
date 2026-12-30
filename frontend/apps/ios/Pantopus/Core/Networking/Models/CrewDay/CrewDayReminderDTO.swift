//
//  CrewDayReminderDTO.swift
//  Pantopus
//
//  One reminder for a paid visit, in half a year or a year (`backend/services/crewDay/season.js`). Nothing is ever booked.
//

import Foundation

struct CrewDayReminderDTO: Decodable, Hashable {
    struct Choice: Decodable, Hashable, Identifiable {
        @Kept var months: Int
        /// "In a year".
        @Kept var label: String
        /// "We'll write around Wednesday, Dec 1, 2027."
        @Kept var text: String

        var id: Int {
            months
        }
    }

    @Kept var on: Bool
    @Kept var months: Int
    /// Only those whose time is still ahead.
    @KeptList var choices: [Choice]
    @Kept var text: String
}

/// The reminder as the server says it. A server from before it has only the older switch, which one that says "none" has not.
struct CrewDayReminderAnswer: Decodable, Hashable {
    let isKnown: Bool
    let now: CrewDayReminderDTO?
}

extension KeyedDecodingContainer {
    func decode(_: CrewDayReminderAnswer.Type, forKey key: Key) throws -> CrewDayReminderAnswer {
        CrewDayReminderAnswer(isKnown: contains(key), now: try? decodeIfPresent(CrewDayReminderDTO.self, forKey: key))
    }
}
