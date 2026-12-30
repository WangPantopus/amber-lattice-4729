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
        /// What came of it, in one sentence.
        @KeptPart var text: String?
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
