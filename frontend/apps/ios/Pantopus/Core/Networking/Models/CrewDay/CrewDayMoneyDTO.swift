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
    /// One for each rate that these homes pay.
    @KeptList var rates: [CrewDayFeeDTO]
    @Kept var projectedNetCents: Int
    @Kept var collectedCents: Int
    @Kept var awaitingPayoutCents: Int
    @Kept var paidOutCents: Int
    @Kept var inReviewCents: Int
    @Kept var pausedCents: Int
    @Kept var refundedCents: Int
    @Kept var cardProblemCents: Int
    /// Counted in `homes` and in no sum: their work stopped, and no price for it is agreed yet.
    @Kept var stoppedHomes: Int

    private enum CodingKeys: String, CodingKey {
        case homes, rates
        case feePct = "fee_pct"
        case feeMixed = "fee_mixed"
        case customerTotalCents = "customer_total_cents"
        case feeCents = "fee_cents"
        case commissionCents = "commission_cents"
        case cardFeeCents = "card_fee_cents"
        case projectedNetCents = "projected_net_cents"
        case collectedCents = "collected_cents"
        case awaitingPayoutCents = "awaiting_payout_cents"
        case paidOutCents = "paid_out_cents"
        case inReviewCents = "in_review_cents"
        case pausedCents = "paused_cents"
        case refundedCents = "refunded_cents"
        case cardProblemCents = "card_problem_cents"
        case stoppedHomes = "stopped_homes"
    }
}
