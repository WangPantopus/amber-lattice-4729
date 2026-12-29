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
    @Kept var feeCents: Int
    @Kept var projectedNetCents: Int
    @Kept var collectedCents: Int
    @Kept var awaitingPayoutCents: Int
    @Kept var paidOutCents: Int
    @Kept var inReviewCents: Int
    @Kept var pausedCents: Int
    @Kept var refundedCents: Int
    @Kept var cardProblemCents: Int

    private enum CodingKeys: String, CodingKey {
        case homes
        case feePct = "fee_pct"
        case feeMixed = "fee_mixed"
        case customerTotalCents = "customer_total_cents"
        case feeCents = "fee_cents"
        case projectedNetCents = "projected_net_cents"
        case collectedCents = "collected_cents"
        case awaitingPayoutCents = "awaiting_payout_cents"
        case paidOutCents = "paid_out_cents"
        case inReviewCents = "in_review_cents"
        case pausedCents = "paused_cents"
        case refundedCents = "refunded_cents"
        case cardProblemCents = "card_problem_cents"
    }
}
