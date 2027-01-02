//
//  CrewDaySavedFormDTO.swift
//  Pantopus
//
//  What a day was set up with, as its crew saved it.
//

import Foundation

extension CrewDayDetailDTO {
    /// The day's saved form, to change it or start another like it.
    struct Form: Decodable, Hashable {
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
        @KeptPart var mix: Places?
        @KeptList var busy: [CrewDayBusy]
        @Kept var replyHours: Int
        @Kept var taxRateBp: Int
        /// The crew said that this work isn't taxed; nil from a server that doesn't ask.
        @KeptPart var notTaxed: Bool?
        /// What stands about the tax, or that it is still to be said.
        @KeptPart var taxText: String?
        /// Goes back with a change, so that it never undoes somebody else's. Nil from a server without it.
        @KeptPart var version: String?

        private enum CodingKeys: String, CodingKey {
            case center, commitment, busy, places, mix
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
            case version = "form_version"
        }

        struct Places: Decodable, Hashable {
            @Kept var text: String
        }
    }
}
