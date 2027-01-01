//
//  CrewDayFeeDTO.swift
//  Pantopus
//
//  What Pantopus and the card cost a crew: another rate for a customer it had before than for one Pantopus brought.
//

import Foundation

struct CrewDayFeeDTO: Decodable, Hashable {
    /// `pantopus`: new to this crew through Pantopus, which then pays for the card too. `own`: it had paid the crew before.
    @Kept var basis: String
    /// "Paid you before: 2% and the card's fee".
    @Kept var text: String
}
