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
        /// The team that has it, where the business has several.
        @KeptPart var teamName: String?
        /// It is another team's: it doesn't take this one's time.
        @Kept var otherTeam: Bool

        private enum CodingKeys: String, CodingKey {
            case id, what, start, end
            case timeText = "time_text"
            case teamName = "team_name"
            case otherTeam = "other_team"
        }
    }

    /// What the first paid days take on this date; nil for a crew outside them, and from an older server.
    struct Rule: Decodable, Hashable {
        /// Whether a day may be on it.
        @Kept var ok: Bool
        /// "10:00".
        @Kept var from: String
        @Kept var to: String
        @Kept var hoursText: String
        /// Why this date can't be taken, whatever the reason.
        @KeptPart var why: String?
        /// What has to happen for a date that can be taken: a Saturday needs somebody on duty.
        @KeptPart var note: String?

        private enum CodingKeys: String, CodingKey {
            case ok, from, to, why, note
            case hoursText = "hours_text"
        }
    }

    /// Whether the asked hours are in daylight, in the server's words.
    struct Daylight: Decodable, Hashable {
        @Kept var text: String
        /// Nil without hours.
        @KeptPart var fits: Bool?
    }

    /// Whether the saved day's people are on another route then, in the server's words.
    struct Team: Decodable, Hashable {
        @Kept var text: String
        @Kept var free: Bool
    }

    @KeptList var jobs: [Job]
    /// When somebody is busy in a calendar outside Pantopus, without an id. Shown and counted, and never kept with the day: saved as
    /// its busy hours they would outlast the calendar. Empty while calendars are off, and from an older server.
    @KeptList var calendarTimes: [Job]
    @KeptPart var rule: Rule?
    /// Nil where no place is known, and from an older server.
    @KeptPart var daylight: Daylight?
    /// Nil while nobody was picked for the day.
    @KeptPart var team: Team?

    /// A date that couldn't be read: nothing is known of it.
    static let none = CrewDayJobsDTO(jobs: [], calendarTimes: [], rule: nil, daylight: nil, team: nil)

    private enum CodingKeys: String, CodingKey {
        case jobs, daylight, team
        case calendarTimes = "calendar_times"
        case rule = "pilot_day"
    }
}
