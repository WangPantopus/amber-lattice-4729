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
    /// Sales tax that Pantopus collects itself, for one home: it is neither the crew's nor a fee.
    @Kept var taxWithheldCents: Int
    /// What the crew keeps still holds sales tax.
    @Kept var taxInside: Bool

    private enum CodingKeys: String, CodingKey {
        case basis, text
        case taxWithheldCents = "tax_withheld_cents"
        case taxInside = "tax_inside"
    }
}

/// Homes whose money went back, and nobody can say yet what the crew gets of them. The day's money, its statement and its result
/// each have one of their own: it speaks for the sums of that page alone.
struct CrewDayWorkingDTO: Decodable, Hashable {
    @Kept var homes: Int
    @Kept var text: String
    /// No home's share is known: the sums are 0 there, and mean nothing.
    @Kept var all: Bool
}
