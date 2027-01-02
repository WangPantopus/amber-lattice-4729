//
//  DeliveryPreviewDTOs.swift
//  Pantopus
//
//  A bag the shop brings itself: where it goes, and what the server says of that way and of picking it up. Every amount is the server's,
//  and a tax that isn't known yet is said to be.
//

import Foundation

/// Where a bag goes. Sent with the bag it is priced or ordered for and nowhere else: never kept on the phone, and printed, in a log or a
/// crash report, it says nothing.
public struct DeliveryAddressBody: Encodable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public let recipient: String
    public let street: String
    public let unit: String?
    public let city: String
    public let state: String
    public let zip: String
    public let phone: String?
    public let wayIn: String?

    public var description: String {
        "An address"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror {
        Mirror(self, children: [])
    }

    private enum CodingKeys: String, CodingKey {
        case recipient, street, unit, city, state, zip, phone
        case wayIn = "way_in"
    }
}

/// A time the shop brings orders in, and until when an order for it can be placed.
public struct DeliverySlotDTO: Decodable, Sendable, Hashable, Identifiable {
    public let startAt: String
    public let endAt: String
    /// "Sat, Jan 2 · 11:00 AM–1:00 PM", in the shop's own time.
    public let text: String
    /// "Thu, Dec 31 at 12:00 PM".
    public let orderByText: String?

    public var id: String {
        startAt
    }

    private enum CodingKeys: String, CodingKey {
        case text
        case startAt = "scheduled_for_at"
        case endAt = "pickup_window_end_at"
        case orderByText = "order_by_text"
    }
}

/// How a bag can be had: picked up, brought by the shop, or shipped by a carrier.
public enum FulfillmentWay: String, Sendable, Hashable, CaseIterable {
    case pickup
    case delivery = "local_delivery"
    case shipping
}

/// One way for this very bag, and what it comes to that way.
public struct FulfillmentOptionDTO: Decodable, Sendable, Hashable {
    /// Nil for a way this app doesn't know yet, which isn't shown.
    public let way: FulfillmentWay?
    public let totalText: String
    public let taxKnown: Bool
    /// Why not this bag.
    public let reason: String?
    public let minOrderCents: Int?
    public let toMinimumCents: Int?
    /// What of the bag the shop doesn't bring.
    public let blockedItemIds: [String]
    /// "Leaves within 2 business days", of shipping.
    public let leavesText: String?

    private enum CodingKeys: String, CodingKey {
        case mode, reason
        case leavesText = "leaves_text"
        case totalText = "total_text"
        case taxKnown = "tax_known"
        case minOrderCents = "min_order_cents"
        case toMinimumCents = "to_minimum_cents"
        case blockedItemIds = "blocked_item_ids"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        way = try FulfillmentWay(rawValue: c.decode(String.self, forKey: .mode))
        totalText = try c.decode(String.self, forKey: .totalText)
        taxKnown = c.lenient(Bool.self, forKey: .taxKnown) ?? false
        reason = c.lenient(String.self, forKey: .reason)
        minOrderCents = c.lenient(Int.self, forKey: .minOrderCents)
        toMinimumCents = c.lenient(Int.self, forKey: .toMinimumCents)
        blockedItemIds = c.lenient([String].self, forKey: .blockedItemIds) ?? []
        leavesText = c.lenient(String.self, forKey: .leavesText)
    }
}

/// The delivery, or the shipping, of a bag that was priced for one.
public struct BagFulfillmentDTO: Decodable, Sendable, Hashable {
    /// What was priced; nil from an older server, which priced only delivery.
    public let way: FulfillmentWay?
    /// Why it can't be brought; nil while nothing stands in the way.
    public let reason: String?
    /// "Free", or "$6.00".
    public let feeText: String?
    public let isFree: Bool
    /// The shop brings it for nothing from here on; nil where it never does.
    public let freeFromCents: Int?
    public let remainingCents: Int?
    public let remainingText: String?
    public let minOrderCents: Int?
    public let toMinimumCents: Int?
    public let maxMiles: Int?
    public let blockedItemIds: [String]
    /// False: the tax isn't in the total yet, and nobody says it is zero.
    public let taxKnown: Bool
    public let times: [DeliverySlotDTO]
    /// What of it costs more to ship on top of the fee, also when shipping is free.
    public let bigItems: [BigItem]
    /// "Leaves within 2 business days". No day of arrival: nobody has promised one.
    public let leavesText: String?
    /// What of the items counts toward free.
    public let eligibleCents: Int?

    public struct BigItem: Decodable, Sendable, Hashable {
        public let itemId: String?
        public let name: String
        public let chargeText: String

        private enum CodingKeys: String, CodingKey {
            case name
            case itemId = "catalog_item_id"
            case chargeText = "charge_text"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case reason, times, mode
        case bigItems = "big_items"
        case leavesText = "leaves_text"
        case eligibleCents = "eligible_cents"
        case feeText = "fee_text"
        case isFree = "is_free"
        case freeFromCents = "free_from_cents"
        case remainingCents = "remaining_cents"
        case remainingText = "remaining_text"
        case minOrderCents = "min_order_cents"
        case toMinimumCents = "to_minimum_cents"
        case maxMiles = "max_miles"
        case blockedItemIds = "blocked_item_ids"
        case taxKnown = "tax_known"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        way = c.lenient(String.self, forKey: .mode).flatMap(FulfillmentWay.init(rawValue:))
        bigItems = c.lossyList(BigItem.self, forKey: .bigItems)
        leavesText = c.lenient(String.self, forKey: .leavesText)
        eligibleCents = c.lenient(Int.self, forKey: .eligibleCents)
        reason = c.lenient(String.self, forKey: .reason)
        feeText = c.lenient(String.self, forKey: .feeText)
        isFree = c.lenient(Bool.self, forKey: .isFree) ?? false
        freeFromCents = c.lenient(Int.self, forKey: .freeFromCents)
        remainingCents = c.lenient(Int.self, forKey: .remainingCents)
        remainingText = c.lenient(String.self, forKey: .remainingText)
        minOrderCents = c.lenient(Int.self, forKey: .minOrderCents)
        toMinimumCents = c.lenient(Int.self, forKey: .toMinimumCents)
        maxMiles = c.lenient(Int.self, forKey: .maxMiles)
        blockedItemIds = c.lenient([String].self, forKey: .blockedItemIds) ?? []
        taxKnown = c.lenient(Bool.self, forKey: .taxKnown) ?? false
        times = c.lossyList(DeliverySlotDTO.self, forKey: .times)
    }
}

/// What an item's page says of being shipped. Only while the shop really ships it.
public struct ItemShippingDTO: Decodable, Sendable, Hashable {
    /// "$5.00", or "Free".
    public let feeText: String
    public let isFree: Bool
    /// "Leaves within 2 business days, only within WA · Free from $50.00".
    public let text: String

    private enum CodingKeys: String, CodingKey {
        case text
        case feeText = "fee_text"
        case isFree = "is_free"
    }
}

/// What an item's page says of its delivery: what it costs, from when it is free, the smallest order, and the first time it can
/// come. Only while the shop really delivers and brings it.
public struct ItemDeliveryDTO: Decodable, Sendable, Hashable {
    public struct Next: Decodable, Sendable, Hashable {
        /// "Sat, Jan 2 · 11:00 AM–1:00 PM", on the shop's clock.
        public let text: String
        public let timezone: String?
        public let startAt: String
        /// Until when it can be ordered for then.
        public let orderBy: String

        private enum CodingKeys: String, CodingKey {
            case text, timezone
            case startAt = "scheduled_for_at"
            case orderBy = "order_by"
        }
    }

    /// "$5.00", or "Free".
    public let feeText: String
    public let isFree: Bool
    public let freeFromText: String?
    public let minOrderText: String?
    public let next: Next?

    private enum CodingKeys: String, CodingKey {
        case next
        case feeText = "fee_text"
        case isFree = "is_free"
        case freeFromText = "free_from_text"
        case minOrderText = "min_order_text"
    }

    /// "Sat, Jan 2 · 11:00 AM–1:00 PM · Free from $50.00 · $15.00 smallest order". `saysTime`: false once its last moment to order
    /// passed on a page that is open.
    func words(saysTime: Bool = true, now: Date = Date()) -> String {
        var first: String?
        if saysTime, let next, let by = StorefrontTime.date(next.orderBy), by > now {
            let start = StorefrontTime.date(next.startAt) ?? by
            first = next.text + (StorefrontTime.otherZoneName(next.timezone, now: start).map { " (\($0))" } ?? "")
        }
        return [first, freeFromText.map { "Free from \($0)" }, minOrderText.map { "\($0) smallest order" }]
            .compactMap(\.self)
            .joined(separator: " \u{00B7} ")
    }
}
