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

/// A day in the crew's list.
struct CrewDayCardDTO: Decodable, Hashable, Identifiable {
    struct State: Decodable, Hashable {
        @Kept var key: String
        @Kept var label: String
        @Kept var tone: String
        @Kept var title: String
        @Kept var body: String
        /// While a day isn't decided: what its title counts, homes at first and later cards that hold.
        @KeptPart var progress: Progress?

        struct Progress: Decodable, Hashable {
            let done: Int
            let of: Int
        }
    }

    @Kept var id: String
    @Kept var title: String
    @Kept var streetLabel: String
    @Kept var city: String
    @KeptPart var serviceDate: String?
    @KeptPart var status: String?
    @Kept var dateText: String
    @Kept var windowText: String
    let state: State
    @KeptPart var capacity: Int?
    @KeptPart var minHomes: Int?
    @Kept var committed: Int
    @Kept var needsReply: Int
    @KeptPart var teamName: String?

    private enum CodingKeys: String, CodingKey {
        case id, title, city, state, capacity, committed
        case status
        case serviceDate = "service_date"
        case teamName = "team_name"
        case streetLabel = "street_label"
        case dateText = "date_text"
        case windowText = "window_text"
        case minHomes = "min_homes"
        case needsReply = "needs_reply"
    }
}
