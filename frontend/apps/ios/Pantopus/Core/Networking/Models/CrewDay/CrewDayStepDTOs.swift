//
//  CrewDayStepDTOs.swift
//  Pantopus
//
//  A visit in steps, and who sees what from when, in the server's words (`backend/services/crewDay/steps.js`). A new step or
//  line may come: draw what comes.
//

import Foundation

struct CrewDayStepDTO: Decodable, Hashable {
    @Kept var key: String
    @Kept var title: String
    @KeptPart var text: String?
    /// `done`, `now`, `next` or `failed`.
    @Kept var state: String

    /// The state for somebody who hears the page.
    var spoken: String {
        switch state {
        case "done": "Done"
        case "now": "Now"
        case "failed": "Didn't work"
        default: "Not yet"
        }
    }
}

struct CrewDayLineOfWordsDTO: Decodable, Hashable {
    @Kept var key: String
    @Kept var text: String
}
