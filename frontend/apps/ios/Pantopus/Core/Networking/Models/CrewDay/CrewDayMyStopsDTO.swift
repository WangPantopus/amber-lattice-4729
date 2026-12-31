//
//  CrewDayMyStopsDTO.swift
//  Pantopus
//
//  A worker's own stops of today and tomorrow, for a phone without a signal (`my_stops`). Nothing in here says whose home it is,
//  where it is or how to get in, and nothing in it allows anything: the server checks a stop and a report when they arrive.
//

import Foundation

struct CrewDayMyStopsDTO: Decodable, Hashable {
    struct Stop: Decodable, Hashable {
        let id: String
        let dayId: String
        /// "Stop 3": only a name. Which stop it is goes by its id.
        @Kept var number: Int
        @Kept var date: String
        /// The kind of work first, then `add_ons` and `extra_work` where it is so.
        @Kept var work: [String]
        /// `to_do`, `started`, `stopped` or `skipped`.
        @Kept var state: String
        /// Its day on that street, midnight to midnight.
        let from: String
        let until: String
        /// The keys of the reasons that can stop it as it stands.
        @Kept var stop: [String]
        /// `now`, `late`, `access`, `wait`, `done` or `no`; one this app doesn't know counts as `wait`.
        @Kept var report: String

        private enum CodingKeys: String, CodingKey {
            case id, date, work, state, from, until, stop, report
            case dayId = "day_id"
            case number = "n"
        }
    }

    /// Until when this list speaks: a home whose day begins then or later isn't touched by it.
    let completeUntil: String
    @KeptPart var contact: CrewDayPhoneDTO?
    let stops: [Stop]

    private enum CodingKeys: String, CodingKey {
        case contact, stops
        case completeUntil = "complete_until"
    }
}

/// `GET /business/:id/my-stops`: the list by itself.
struct CrewDayMyStopsAnswer: Decodable {
    let myStops: CrewDayMyStopsDTO

    private enum CodingKeys: String, CodingKey {
        case myStops = "my_stops"
    }
}

/// `GET /my-stops/:id`: whether a kept report may go, asked without leaving a trace.
struct CrewDayMayReportDTO: Decodable {
    @Kept var mine: Bool
    @Kept var report: String
}
