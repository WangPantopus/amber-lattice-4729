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
    /// When it ends by itself.
    public let until: String?
    /// "I reserved Alex until 2:30 PM".
    public let title: String
    public let lead: String
    public let line: String
    public let rows: [DealRowDTO]
    /// Why Pantopus chose them, as it was then. Nil for whoever didn't give the instruction.
    public let why: String?
    public let whatHappens: ItemReservation.Words
    public let othersSee: ItemReservation.Words
    /// "Pay $85 and book".
    public let pay: Button
    /// Nil while the payment is open.
    public let cancel: Button?

    private enum CodingKeys: String, CodingKey {
        case badge, state, until, title, lead, line, rows, why, pay, cancel
        case bidId = "bid_id"
        case whatHappens = "what_happens"
        case othersSee = "others_see"
    }
}

/// The same, as the helper reads it: that somebody waits, until when, and that nothing is booked.
public struct GigReservedForYou: Decodable, Sendable, Hashable {
    public let badge: DealBadge?
    public let state: String
    /// When it ends by itself.
    public let until: String?
    public let title: String
    public let line: String
    /// When it would be, and what they would receive.
    public let rows: [DealRowDTO]?
}

public struct GigReservationReceiptResponse: Decodable, Sendable {
    public let receipt: GigReservationReceipt
}

public struct GigReservationReceipt: Decodable, Sendable, Hashable {
    public let badge: DealBadge?
    public let state: String
    public let rows: [DealRowDTO]
}

public extension GigCompareResponse {
    /// Somebody is booked for this task.
    struct Booked: Decodable, Sendable, Hashable {
        /// "You booked Jamie".
        public let title: String
        public let line: String?
        public let badge: DealBadge?
        /// "See the booking".
        public let button: String?
        public let bidId: String?

        private enum CodingKeys: String, CodingKey {
            case title, line, badge, button
            case bidId = "bid_id"
        }
    }

    /// The poster's own instruction for this task.
    struct Deal: Decodable, Sendable, Hashable {
        public let id: String
        /// `on`, `paused` or `over`.
        public let state: String?
        public let revision: Int?
        /// `assist` or `negotiate`.
        public let level: String?
        /// `handle` where it also reserves one helper by itself.
        public let chosenLevel: String?

        private enum CodingKeys: String, CodingKey {
            case id, state, revision, level
            case chosenLevel = "chosen_level"
        }
    }
}

/// A yes to a counter-offer that also asks for more work names that work.
public struct AcceptCounterBody: Encodable, Sendable {
    /// Nil where it asks for a price alone.
    public let include: [String]?
    /// The task as it was read.
    public var readKey: String?

    private enum CodingKeys: String, CodingKey {
        case include
        case readKey = "read_key"
    }
}
