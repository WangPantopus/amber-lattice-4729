//
//  CrewDayTeamDTOs.swift
//  Pantopus
//
//  A crew's teams, vehicles and barriers, and each team's schedule (`backend/services/crewDay/teams.js`). Only a business that
//  may run several routes at once has any of it; homes and the public read nothing of it.
//

import Foundation

/// `GET /business/:id/teams`, and what every write there answers. `on` false: there is no such page.
struct CrewDayTeamsDTO: Decodable, Hashable {
    struct Member: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        /// No longer in the business.
        @Kept var left: Bool
    }

    struct Work: Decodable, Hashable {
        @Kept var service: String
        @Kept var label: String
        /// The last date it may do this work; nil for no end.
        @KeptPart var until: String?
        @Kept var over: Bool
        @Kept var text: String
    }

    struct Span: Codable, Hashable {
        var start: String
        var end: String
    }

    struct Off: Codable, Hashable {
        var from: String
        var to: String?
    }

    struct Area: Codable, Hashable {
        var latitude: Double
        var longitude: Double
        var radiusM: Int

        private enum CodingKeys: String, CodingKey {
            case latitude, longitude
            case radiusM = "radius_m"
        }
    }

    struct Far: Decodable, Hashable {
        @Kept var allowed: Bool
        @Kept var text: String
    }

    struct Team: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        @KeptList var people: [Member]
        @KeptList var equipmentIds: [String]
        @KeptList var work: [Work]
        /// "1" is Monday; nil means any day, any hour.
        @KeptPart var hours: [String: [Span]]?
        @KeptList var daysOff: [Off]
        @KeptPart var area: Area?
        @Kept var reachM: Int
        @KeptPart var far: Far?
        @KeptPart var minutesBetween: Int?
        @KeptList var needs: [String]
        @Kept var coming: Int
        @Kept var updatedAt: String

        private enum CodingKeys: String, CodingKey {
            case id, name, people, work, hours, area, far, needs, coming
            case equipmentIds = "equipment_ids"
            case daysOff = "days_off"
            case reachM = "reach_m"
            case minutesBetween = "minutes_between"
            case updatedAt = "updated_at"
        }
    }

    struct Equipment: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        /// "vehicle" or "equipment".
        @Kept var kind: String
        @KeptList var out: [Off]
        @KeptList var teams: [String]
    }

    struct Barrier: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        /// [latitude, longitude], from one end to the other.
        @KeptList var line: [[Double]]
        @Kept var minutes: Int
    }

    struct Person: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
    }

    struct Service: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String

        var id: String {
            key
        }
    }

    struct Reach: Decodable, Hashable, Identifiable {
        @Kept var meters: Int
        @Kept var label: String
        @Kept var needsYes: Bool

        var id: Int {
            meters
        }

        private enum CodingKeys: String, CodingKey {
            case meters, label
            case needsYes = "needs_yes"
        }
    }

    /// An open day that names no team, which takes the whole business's time.
    struct LooseDay: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var title: String
        @Kept var dateText: String

        private enum CodingKeys: String, CodingKey {
            case id, title
            case dateText = "date_text"
        }
    }

    @Kept var on: Bool
    @KeptList var teams: [Team]
    @KeptList var equipment: [Equipment]
    @KeptList var barriers: [Barrier]
    @KeptList var people: [Person]
    @KeptList var services: [Service]
    @KeptList var reaches: [Reach]
    @KeptList var withoutTeam: [LooseDay]

    private enum CodingKeys: String, CodingKey {
        case on, teams, equipment, barriers, people, services, reaches
        case withoutTeam = "without_team"
    }
}

/// A day's team as its crew reads it: who it is, what it brings and what is missing. Homes never read it.
struct CrewDayDayTeamDTO: Decodable, Hashable {
    struct Thing: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
    }

    @Kept var id: String
    @Kept var name: String
    @KeptList var equipment: [Thing]
    @KeptList var needs: [String]
}

/// `GET /business/:id/schedule`: what takes each team's time, and what takes everybody's.
struct CrewDayScheduleDTO: Decodable, Hashable {
    struct Entry: Decodable, Hashable {
        @Kept var date: String
        @Kept var dateText: String
        @Kept var timeText: String
        /// crew_day, moved_visit, appointment, request or calendar.
        @Kept var kind: String
        /// Only a Crew Day has one.
        @KeptPart var title: String?
        @KeptPart var crewDayId: String?
        @KeptList var shares: [String]

        private enum CodingKeys: String, CodingKey {
            case date, kind, title, shares
            case dateText = "date_text"
            case timeText = "time_text"
            case crewDayId = "crew_day_id"
        }
    }

    struct Team: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        @KeptList var spans: [Entry]
    }

    @KeptList var teams: [Team]
    @KeptList var business: [Entry]
}
