//
//  CrewDayLateDTOs.swift
//  Pantopus
//
//  A crew that runs late (`backend/services/crewDay/dayOf.js`). A home hears the new time within the hours it agreed to, is asked
//  first outside them, or can't be reached that day any more. The server works out which; nothing here does.
//

import Foundation

/// What each choice would do, before anybody taps. Only a server that asks first sends it.
struct CrewDayRunningLateDTO: Decodable, Hashable {
    struct Choice: Decodable, Hashable, Identifiable {
        @Kept var minutes: Int
        /// "4 homes hear it. 2 are asked first. 1 can't be reached today."
        @KeptPart var text: String?

        var id: Int {
            minutes
        }
    }

    @KeptList var choices: [Choice]
}

/// One home after "Running late".
struct CrewDayLateHomeDTO: Decodable, Hashable, Identifiable {
    @Kept var id: String
    @Kept var label: String
    /// `told`, `asked` or `cannot`.
    @Kept var kind: String
    @KeptPart var text: String?
}
