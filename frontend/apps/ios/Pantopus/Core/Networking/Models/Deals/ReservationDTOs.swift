//
//  ReservationDTOs.swift
//  Pantopus
//
//  One helper Pantopus keeps for a poster who let it handle everything (`docs/product/deal-agent/09-commitment-contract.md`, section 4),
//  as each of the two reads it.
//

import Foundation

/// One helper kept for two hours, so that their poster can pay (`09-commitment-contract.md`, section 4).
public struct GigReservation: Decodable, Sendable, Hashable {
    public struct Button: Decodable, Sendable, Hashable {
        public let label: String
    }

    public let bidId: String
    public let badge: DealBadge?
    /// `reserved` or `paying`.
    public let state: String
    /// "I reserved Alex until 2:30 PM".
    public let title: String
    public let lead: String
    public let line: String
    public let rows: [DealRowDTO]
    public let whatHappens: ItemReservation.Words
    public let othersSee: ItemReservation.Words
    /// "Pay $85 and book".
    public let pay: Button
    /// Nil while the payment is open.
    public let cancel: Button?

    private enum CodingKeys: String, CodingKey {
        case badge, state, title, lead, line, rows, pay, cancel
        case bidId = "bid_id"
        case whatHappens = "what_happens"
        case othersSee = "others_see"
    }
}

/// The same, as the helper reads it: that somebody waits, until when, and that nothing is booked.
public struct GigReservedForYou: Decodable, Sendable, Hashable {
    public let badge: DealBadge?
    public let state: String
    public let title: String
    public let line: String
}

public struct GigReservationReceiptResponse: Decodable, Sendable {
    public let receipt: GigReservationReceipt
}

public struct GigReservationReceipt: Decodable, Sendable, Hashable {
    public let badge: DealBadge?
    public let state: String
    public let rows: [DealRowDTO]
}
