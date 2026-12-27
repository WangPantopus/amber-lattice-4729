//
//  GigViewerBidDTOs.swift
//  Pantopus
//
//  Envelope for `GET /api/gigs/:id/my-bid`. The row itself decodes into the
//  existing `BidDTO` (Models/Offers/OffersDTOs.swift) — the same shape My
//  Bids already renders — so the gig detail and My Bids agree field-for-
//  field on status / counter state.
//

import Foundation

/// Envelope from `GET /api/gigs/:id/my-bid`
/// (`backend/routes/gigs.js:7905`). `bid` is `null` when the signed-in
/// viewer has not bid on this gig.
public struct GigMyBidResponse: Decodable, Sendable {
    public let bid: BidDTO?
    /// The viewer has already named another price on this task, in any offer: one each.
    public let priceSuggested: Bool?
    /// Their poster has two hours to pay; nothing is booked.
    public var reservation: GigReservedForYou?
    /// For a day after it ended, while their offer still waits.
    public var endedReservation: GigEndedReservation?

    enum CodingKeys: String, CodingKey {
        case bid, reservation
        case endedReservation = "ended_reservation"
        case priceSuggested = "price_suggested"
    }

    public init(bid: BidDTO?, priceSuggested: Bool? = nil) {
        self.bid = bid
        self.priceSuggested = priceSuggested
    }
}

/// "You're free again" for the helper, "Your time for Alex ran out" for the poster: for whoever missed the notice.
public struct GigEndedReservation: Decodable, Sendable, Hashable {
    public let title: String
    public let line: String?
}

/// Statuses in which the viewer's bid is still live on the gig. Anything
/// else (`withdrawn`, `rejected`, `expired`) leaves the detail screen on
/// its normal "Place bid" path so the viewer can bid again.
public enum ViewerBidStatus {
    public static let active: Set<String> = ["pending", "countered", "accepted"]

    /// Statuses the backend still lets the bidder edit or withdraw
    /// (`PUT`/`DELETE .../bids/:bidId`, gigs.js:4166 + gigs.js:5440).
    public static let mutable: Set<String> = ["pending", "countered"]
}
