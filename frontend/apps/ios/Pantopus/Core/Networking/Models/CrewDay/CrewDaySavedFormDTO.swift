//
//  CrewDaySavedFormDTO.swift
//  Pantopus
//
//  What a day was set up with, as its crew saved it.
//

import Foundation

struct CrewDayPoint: Codable, Hashable {
    var latitude: Double
    var longitude: Double
}

/// Offered to editors only. Missing either field invalidates the whole offer. Neither field gives advance consent.
struct CrewDayTripControls: Decodable, Hashable {
    let leastProceeds: Bool
    let acceptsItself: Bool

    private enum CodingKeys: String, CodingKey {
        case leastProceeds = "least_proceeds"
        case acceptsItself = "accepts_itself"
    }
}

/// Only the conditions the crew can enter. Advance acceptance is never copied from a saved day or template.
struct CrewDayTripTerms: Codable, Hashable {
    var minProceedsCents: Int?
    var maxStops: Int?
    var minutes: Int?
    var travelMinutes: Int?
    var stories: [Int]?
    var packages: [String]?

    var isEmpty: Bool {
        self == Self()
    }

    private enum CodingKeys: String, CodingKey {
        case minProceedsCents = "min_proceeds_cents"
        case maxStops = "max_stops"
        case travelMinutes = "travel_minutes"
        case minutes, stories, packages
    }
}

extension CrewDayDetailDTO {
    /// An editor can see a second minimum on a private day. Never repeat it to households or use it to decide the trip.
    var publicMinimum: Int? {
        guard !hasTripConditions, form.commitment == "conditional", let count = offer.minHomes, count > 0 else { return nil }
        return count
    }

    var publicCondition: String {
        if let text = publicStanding?.text, !text.isEmpty { return text }
        if let text = offer.standing?.text, !text.isEmpty { return text }
        return "Goes ahead once enough work is booked on this street."
    }

    /// The day's saved form, to change it or start another like it.
    struct Form: Decodable, Hashable {
        @KeptPart var worth: CrewDayTripTerms?
        @KeptPart var worthText: [String]?
        @KeptPart var center: CrewDayPoint?
        @Kept var radiusM: Int
        @Kept var windowStart: String
        @Kept var windowEnd: String
        @Kept var commitment: String
        @KeptPart var decideBy: String?
        @KeptPart var bookingClosesAt: String?
        @KeptPart var minutesPerHome: Int?
        /// The day takes fewer homes than its crew set, since another job came onto its calendar. Nil while nothing is taken away.
        @KeptPart var places: Places?
        @KeptList var busy: [CrewDayBusy]
        @Kept var replyHours: Int
        @Kept var taxRateBp: Int
        /// The crew said that this work isn't taxed; nil from a server that doesn't ask.
        @KeptPart var notTaxed: Bool?
        /// What stands about the tax, or that it is still to be said.
        @KeptPart var taxText: String?

        private enum CodingKeys: String, CodingKey {
            case center, commitment, busy, places, worth
            case worthText = "worth_text"
            case radiusM = "radius_m"
            case windowStart = "window_start"
            case windowEnd = "window_end"
            case decideBy = "decide_by"
            case bookingClosesAt = "booking_closes_at"
            case minutesPerHome = "minutes_per_home"
            case replyHours = "reply_hours"
            case taxRateBp = "tax_rate_bp"
            case notTaxed = "not_taxed"
            case taxText = "tax_text"
        }

        struct Places: Decodable, Hashable {
            @Kept var text: String
        }
    }
}
