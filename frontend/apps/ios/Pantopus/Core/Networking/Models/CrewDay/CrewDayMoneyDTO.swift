//
//  CrewDayMoneyDTO.swift
//  Pantopus
//
//  What a crew's day brings in, as the server adds it up.
//

import Foundation

/// Projected, collected and paid out: three different things, never shown as one.
struct CrewDayMoneyDTO: Decodable, Hashable {
    @Kept var homes: Int
    @Kept var feePct: Double
    /// The homes pay different rates: `feePct` is only the first one's.
    @Kept var feeMixed: Bool
    @Kept var customerTotalCents: Int
    /// Everything that isn't the crew's: Pantopus's fee, and for a customer the crew had before the card's as well.
    @Kept var feeCents: Int
    /// The two apart; nil from a server that adds them up.
    @KeptPart var commissionCents: Int?
    @KeptPart var cardFeeCents: Int?
    /// Sales tax that Pantopus collects and pays itself: in what homes pay, no fee, and not the crew's.
    @Kept var taxWithheldCents: Int
    /// One for each rate that these homes pay.
    @KeptList var rates: [CrewDayFeeDTO]
    @Kept var projectedNetCents: Int
    @Kept var collectedCents: Int
    @Kept var awaitingPayoutCents: Int
    @Kept var paidOutCents: Int
    @Kept var inReviewCents: Int
    @Kept var pausedCents: Int
    @Kept var refundedCents: Int
    /// What homes pay that aren't on the route yet: in no sum above. An older server has it under a card's name.
    @KeptPart private var offRoute: Int?
    @Kept private var cardProblemCents: Int
    /// Counted in `homes` and in no sum: their work stopped, and no price for it is agreed yet.
    @Kept var stoppedHomes: Int
    /// Homes that moved to another date are in no sum until their work is done; nil where there is none.
    @KeptPart var moved: Words?
    /// Homes whose share is being worked out are in no sum either.
    @KeptPart var working: Words?

    struct Words: Decodable, Hashable {
        @KeptPart var text: String?
    }

    var offRouteCents: Int {
        offRoute ?? cardProblemCents
    }

    private enum CodingKeys: String, CodingKey {
        case homes, rates, moved, working
        case feePct = "fee_pct"
        case feeMixed = "fee_mixed"
        case customerTotalCents = "customer_total_cents"
        case feeCents = "fee_cents"
        case commissionCents = "commission_cents"
        case cardFeeCents = "card_fee_cents"
        case taxWithheldCents = "tax_withheld_cents"
        case projectedNetCents = "projected_net_cents"
        case collectedCents = "collected_cents"
        case awaitingPayoutCents = "awaiting_payout_cents"
        case paidOutCents = "paid_out_cents"
        case inReviewCents = "in_review_cents"
        case pausedCents = "paused_cents"
        case refundedCents = "refunded_cents"
        case offRoute = "off_route_cents"
        case cardProblemCents = "card_problem_cents"
        case stoppedHomes = "stopped_homes"
    }
}

/// Going ahead before the minimum: what the button and its sheet say of the homes that are sure, and the number
/// that goes back with the tap. The day's `committed` also counts a spot whose card was refused.
struct CrewDayConfirmWithDTO: Decodable, Hashable {
    let homes: Int
    let button: String
    let title: String
    /// Homes still fixing a card, in words; nil with none.
    @KeptPart var fixingText: String?

    private enum CodingKeys: String, CodingKey {
        case homes, button, title
        case fixingText = "fixing_text"
    }
}

struct CrewDayPoint: Codable, Hashable {
    var latitude: Double
    var longitude: Double
}
