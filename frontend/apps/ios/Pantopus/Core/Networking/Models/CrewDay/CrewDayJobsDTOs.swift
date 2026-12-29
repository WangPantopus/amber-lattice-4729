//
//  CrewDayJobsDTOs.swift
//  Pantopus
//
//  A crew's other work, as hours: never whose job it was to a household.
//

import Foundation

/// Hours a crew is busy on its day, "09:00" to "11:30".
struct CrewDayBusy: Codable, Hashable {
    var start: String
    var end: String
}

/// `GET /business/:id/jobs`: the crew's other jobs on a date.
struct CrewDayJobsDTO: Decodable, Hashable {
    struct Job: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var what: String
        @Kept var start: String
        @Kept var end: String
        @Kept var timeText: String

        private enum CodingKeys: String, CodingKey {
            case id, what, start, end
            case timeText = "time_text"
        }
    }

    @KeptList var jobs: [Job]
}
