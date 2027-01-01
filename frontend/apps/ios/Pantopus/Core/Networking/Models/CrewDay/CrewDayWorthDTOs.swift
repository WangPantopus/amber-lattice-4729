//
//  CrewDayWorthDTOs.swift
//  Pantopus
//
//  What a finished day was worth, beside its sums (`backend/services/crewDay/results.js`): lost tries, the time between homes,
//  what was given back, the fees, and one more stop against the whole route against staying home. What has no number is left out.
//

import Foundation

extension CrewDayResultDTO {
    /// Homes nobody could work at, or the time between homes: one sentence.
    struct Fact: Decodable, Hashable {
        @Kept var text: String
    }

    struct Given: Decodable, Hashable {
        /// `discount` or `refund`.
        @Kept var key: String
        @Kept var text: String
    }

    /// Which fee applied to how many homes.
    struct Fee: Decodable, Hashable {
        @Kept var text: String
        @Kept var homes: Int
    }

    struct Way: Decodable, Hashable {
        /// `route`, `one_stop` or `stay_home`.
        @Kept var key: String
        @KeptPart var perHourCents: Int?
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case key, text
            case perHourCents = "per_hour_cents"
        }
    }
}

/// `GET /business/:id/results/seasons`: settled days only.
struct CrewDaySeasonDTO: Decodable, Hashable, Identifiable {
    @Kept var key: String
    /// "Winter 2026".
    @Kept var label: String
    @Kept var resultCents: Int
    /// How many days and homes, whether the crew's costs are in it, and over how many days the hour is worked out.
    @KeptPart var text: String?

    var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, text
        case resultCents = "result_cents"
    }
}

/// Settled days only.
struct CrewDaySeasonsDTO: Decodable, Hashable {
    @KeptList var seasons: [CrewDaySeasonDTO]
    /// What is in it, for all of them.
    @KeptPart var text: String?
}
