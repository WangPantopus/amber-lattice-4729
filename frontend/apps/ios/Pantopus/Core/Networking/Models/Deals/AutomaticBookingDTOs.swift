//
//  AutomaticBookingDTOs.swift
//  Pantopus
//
//  One helper that Pantopus books by itself, because the poster let it (`docs/product/deal-agent/21-hiring-hold-contract.md`, section 12,
//  behind `deal_auto_hire`). Every sentence is the server's, and each of the two reads their own. Without the switch nothing of it is sent.
//

import Foundation

/// `before_booking`: "I can book Alex from 8 AM, in your hours. Nobody is booked yet."
public struct BeforeBooking: Decodable, Sendable, Hashable {
    public let line: String
    /// Only where it waits for the hours.
    public let changeHours: HoldHoursLink?
    /// The bank is being asked right now.
    public let asking: Bool?

    private enum CodingKeys: String, CodingKey {
        case line, asking
        case changeHours = "change_hours"
    }
}

/// `automatic_booking`, for the two people of the task alone.
public struct AutomaticBooking: Decodable, Sendable, Hashable {
    public struct Cancel: Decodable, Sendable, Hashable {
        /// "Cancel this booking", "Can't make it".
        public let label: String
        /// `reopen_bidding` or `worker_release`.
        public let action: String
        /// "Free until the work starts.", beside the button.
        public let freeLine: String?
        /// That it counts as late, where it does: read before the tap.
        public let lateLine: String?

        private enum CodingKeys: String, CodingKey {
            case label, action
            case freeLine = "free_line"
            case lateLine = "late_line"
        }
    }

    public struct Receipt: Decodable, Sendable, Hashable {
        public let label: String
        public let path: String
        public let month: HoldReceipt.Month?

        /// Its address ends with the bid it is about.
        public var bidId: String {
            path.components(separatedBy: "/").last ?? ""
        }
    }

    public let title: String
    public let line: String
    /// Nil once that time is over, and always for the helper.
    public let freeUntil: String?
    /// "Canceling the whole task is free until 5:02 PM.": not about the button.
    public let freeLine: String?
    /// From when the helper reads the address, while they wait for it.
    public let addressFrom: String?
    /// From when the work can be started, while that is ahead.
    public let startFrom: String?
    /// "You can start from 9:30 AM on Saturday."
    public let startLine: String?
    /// The poster has had this card on their screen. Nil for the helper.
    public let seen: Bool?
    /// "Maya hasn't opened this booking yet."
    public let seenLine: String?
    /// Nil once the work has started.
    public let cancel: Cancel?
    /// Why it was this one: the poster's alone, as the receipt is.
    public let why: String?
    public let receipt: Receipt?

    private enum CodingKeys: String, CodingKey {
        case title, line, seen, cancel, why, receipt
        case freeUntil = "free_until"
        case freeLine = "free_line"
        case addressFrom = "address_from"
        case startFrom = "start_from"
        case startLine = "start_line"
        case seenLine = "seen_line"
    }

    /// The work can't be started yet.
    public var waitsToStart: Bool {
        DealTimes.date(startFrom).map { $0 > .now } ?? false
    }

    /// The next moment at which what stands here is no longer so.
    public var nextChange: String? {
        [freeUntil, addressFrom, startFrom].compactMap { iso in DealTimes.date(iso).flatMap { $0 > .now ? iso : nil } }
            .min { (DealTimes.date($0) ?? .distantFuture) < (DealTimes.date($1) ?? .distantFuture) }
    }
}

public extension GigCompareResponse {
    /// The bank is asked by Pantopus, not by a payment the poster began: there is nothing here for them to finish or to cancel.
    func isAsked(_ bid: GigCompareBid) -> Bool {
        bid.beingBooked == true || bid.isBeingPaid && (beforeBooking?.asking ?? (beforeBooking != nil && !bid.review.enabled))
    }
}

extension AutomaticBooking: ShownIfKnown {}
extension BeforeBooking: ShownIfKnown {}
