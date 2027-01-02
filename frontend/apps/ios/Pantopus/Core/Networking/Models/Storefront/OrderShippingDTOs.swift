//
//  OrderShippingDTOs.swift
//  Pantopus
//
//  An order the shop ships by a carrier, after it was placed: where it is, who carries it and its number, and the steps the shop takes.
//  Every key is optional to this app, so an older server reads as an order without shipping.
//

import Foundation

/// Who carries a parcel, by the server's names.
public enum ShippingCarrier: String, CaseIterable, Encodable, Sendable, Hashable {
    case usps, ups, fedex, dhl, other

    public var name: String {
        switch self {
        case .usps: "USPS"
        case .ups: "UPS"
        case .fedex: "FedEx"
        case .dhl: "DHL"
        case .other: "Another carrier"
        }
    }
}

/// `shipping` on an order, where `delivery` would stand for one the shop brings (never both); each side reads its own keys.
public struct OrderShippingDTO: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        /// At the shop, shipped, back at the shop, lost on the way, or there.
        case here, out, back, lost, done
        /// From a newer server: the order's own words (`status_text`) say where it is.
        case other
    }

    public let state: State
    /// "Leaves by Tue, Jan 5", while it is still at the shop.
    public let leavesByText: String?
    public let isLate: Bool
    public let shippedAt: String?
    /// "usps", and "USPS".
    public let carrier: String?
    public let carrierName: String?
    public let trackingNumber: String?
    public let trackingURL: String?
    /// The shop says the carrier shows it delivered, and the buyer hasn't answered.
    public let saidDeliveredAt: String?
    public let backAt: String?
    public let whyText: String?
    public let lostAt: String?
    public let deliveredAt: String?
    /// It is being cancelled at this moment.
    public let isCalledOff: Bool
    public let leftOut: [OrderDeliveryDTO.LeftOut]

    // The buyer's.

    /// What to know or do now, in the server's words.
    public let line: String?
    public let canConfirm: Bool
    public let canChangeAddress: Bool

    // The shop's.

    /// How many steps it has taken: goes back with the next one, so that an old screen changes nothing.
    public let rev: Int
    public let hasAddress: Bool
    public let isAddressChanged: Bool
    public let waitsForBuyer: Bool

    private enum CodingKeys: String, CodingKey {
        case state, carrier, line, rev
        case leavesByText = "leaves_by_text"
        case isLate = "is_late"
        case shippedAt = "shipped_at"
        case carrierName = "carrier_name"
        case trackingNumber = "tracking_number"
        case trackingURL = "tracking_url"
        case saidDeliveredAt = "said_delivered_at"
        case backAt = "back_at"
        case whyText = "why_text"
        case lostAt = "lost_at"
        case deliveredAt = "delivered_at"
        case isCalledOff = "is_called_off"
        case leftOut = "left_out"
        case canConfirm = "can_confirm"
        case canChangeAddress = "can_change_address"
        case hasAddress = "has_address"
        case isAddressChanged = "address_changed"
        case waitsForBuyer = "waits_for_buyer"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state).map { State(rawValue: $0) ?? .other } ?? .here
        leavesByText = c.lenient(String.self, forKey: .leavesByText)
        isLate = c.lenient(Bool.self, forKey: .isLate) ?? false
        shippedAt = c.lenient(String.self, forKey: .shippedAt)
        carrier = c.lenient(String.self, forKey: .carrier)
        carrierName = c.lenient(String.self, forKey: .carrierName)
        trackingNumber = c.lenient(String.self, forKey: .trackingNumber)
        trackingURL = c.lenient(String.self, forKey: .trackingURL)
        saidDeliveredAt = c.lenient(String.self, forKey: .saidDeliveredAt)
        backAt = c.lenient(String.self, forKey: .backAt)
        whyText = c.lenient(String.self, forKey: .whyText)
        lostAt = c.lenient(String.self, forKey: .lostAt)
        deliveredAt = c.lenient(String.self, forKey: .deliveredAt)
        isCalledOff = c.lenient(Bool.self, forKey: .isCalledOff) ?? false
        leftOut = c.lossyList(OrderDeliveryDTO.LeftOut.self, forKey: .leftOut)
        line = c.lenient(String.self, forKey: .line)
        canConfirm = c.lenient(Bool.self, forKey: .canConfirm) ?? false
        canChangeAddress = c.lenient(Bool.self, forKey: .canChangeAddress) ?? false
        rev = c.lenient(Int.self, forKey: .rev) ?? 0
        hasAddress = c.lenient(Bool.self, forKey: .hasAddress) ?? false
        isAddressChanged = c.lenient(Bool.self, forKey: .isAddressChanged) ?? false
        waitsForBuyer = c.lenient(Bool.self, forKey: .waitsForBuyer) ?? false
    }

    /// The carrier's own page for this parcel; only ever a web page.
    public var trackingLink: URL? {
        trackingURL.flatMap(URL.init(string:)).flatMap { $0.scheme?.lowercased() == "https" ? $0 : nil }
    }

    /// It is with the carrier, as far as anybody knows.
    public var isOnItsWay: Bool {
        state == .out || state == .lost
    }
}

/// `POST …/orders/:orderId/shipping { step, seen, carrier?, number?, why? }`.
public struct OrderShippingStepBody: Encodable, Sendable, Hashable {
    public enum Step: String, Encodable, Sendable, Hashable {
        case ship, number, said, back, lost
    }

    /// Why it came back.
    public enum Why: String, CaseIterable, Encodable, Sendable, Hashable {
        case undeliverable, refused, damaged, other
        case wrongAddress = "wrong_address"
        case notSent = "not_sent"

        public static let allCases: [Why] = [.undeliverable, .refused, .wrongAddress, .damaged, .notSent, .other]

        public var words: String {
            switch self {
            case .undeliverable: "The carrier couldn\u{2019}t deliver it"
            case .refused: "They didn\u{2019}t take it"
            case .wrongAddress: "The address isn\u{2019}t right"
            case .damaged: "It was damaged on the way"
            case .notSent: "It hasn\u{2019}t left after all"
            case .other: "Something else"
            }
        }
    }

    public let step: Step
    public let seen: Int
    public var carrier: ShippingCarrier?
    public var number: String?
    public var why: Why?
}
