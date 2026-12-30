//
//  CrewDayCrewAnswers.swift
//  Pantopus
//
//  What a crew's step answers with: the day, or the home, as it stands after it.
//

import Foundation

/// The day after a step, and how many homes it reached.
struct CrewDayDetailAnswer: Decodable {
    struct Result: Decodable, Hashable {
        @Kept var sent: Int
        @Kept var invited: Int
        @Kept var moved: Int
        /// Running late: one sentence for the crew, and what it means for each home.
        @KeptPart var text: String?
        @KeptList var homes: [CrewDayLateHomeDTO]
    }

    let crewDay: CrewDayDetailDTO
    @KeptPart var result: Result?

    private enum CodingKeys: String, CodingKey {
        case result
        case crewDay = "crew_day"
    }
}

struct CrewDayHomeAnswer: Decodable {
    let home: CrewDayHomePageDTO
}
