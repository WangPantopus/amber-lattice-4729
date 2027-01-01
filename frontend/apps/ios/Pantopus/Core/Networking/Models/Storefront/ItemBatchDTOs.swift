//
//  ItemBatchDTOs.swift
//  Pantopus
//
//  An item offered as one batch: so many of it, picked up in one window, ordered until a last moment ("24 loaves, pickup
//  Saturday 9 to 12, order until Friday noon"). The server holds every order to it; its words are the shop's clock. An item
//  without a batch has none of this, and neither has an answer from an older server.
//

import Foundation

public struct ItemBatchDTO: Decodable, Sendable, Hashable {
    public enum State: String, Decodable, Sendable, Hashable {
        case open
        /// Its last moment to order has passed.
        case closed
        /// The shop stopped it.
        case off

        /// A state this build doesn't know can't be ordered from here.
        public init(from decoder: any Decoder) throws {
            self = try Self(rawValue: decoder.singleValueContainer().decode(String.self)) ?? .off
        }
    }

    public let state: State
    public let orderUntil: String
    public let pickupFrom: String
    public let pickupUntil: String
    public let timezone: String?
    /// "Order until Fri, Jan 1, 12:00 PM", or "Orders closed Fri, Jan 1, 12:00 PM"; nil once its shop stopped it.
    public let orderLine: String?
    /// "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM".
    public let pickupLine: String
    /// Where it is picked up, to the shop's own team only.
    public let placeId: String?

    private enum CodingKeys: String, CodingKey {
        case state, timezone
        case orderUntil = "order_until"
        case pickupFrom = "pickup_from"
        case pickupUntil = "pickup_until"
        case orderLine = "order_line"
        case pickupLine = "pickup_line"
        case placeId = "place_id"
    }

    /// As it is by now: a page read before the last moment is told apart from one read after it.
    public func state(now: Date = Date()) -> State {
        guard state == .open, let end = StorefrontTime.date(orderUntil), end <= now else { return state }
        return .closed
    }

    /// The shop's time zone after `words`, for somebody whose phone reads another clock then.
    private func words(_ words: String, at when: String) -> String {
        guard let date = StorefrontTime.date(when), let zone = StorefrontTime.otherZoneName(timezone, now: date) else { return words }
        return "\(words) (\(zone))"
    }

    public var pickupWords: String {
        words(pickupLine, at: pickupFrom)
    }

    public var orderWords: String {
        orderLine.map { words($0, at: orderUntil) } ?? ""
    }

    /// Whichever of the two is so by now.
    public var closedOrOpenLine: String {
        state() == .open ? orderWords : closedWords
    }

    /// "Orders closed Fri, Jan 1, 12:00 PM", also where the page still has the words from before.
    public var closedWords: String {
        orderWords.replacingOccurrences(of: "Order until", with: "Orders closed", options: .anchored)
    }
}

/// `pickup_window` of a priced bag: there only while a batch is in it.
public struct PickupWindowDTO: Decodable, Sendable, Hashable {
    public struct Item: Decodable, Sendable, Hashable {
        public let catalogItemId: String
        public let name: String
        /// "Sat, Jan 2, 9:00 AM – 12:00 PM", as it is by now.
        public let pickupText: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case catalogItemId = "catalog_item_id"
            case pickupText = "pickup_text"
        }
    }

    /// When it begins; nil where the things in the bag share no time.
    public let from: String?
    /// The first last moment to order among them.
    public let orderUntil: String?
    public let timezone: String?
    public let items: [Item]

    private enum CodingKeys: String, CodingKey {
        case from, items, timezone
        case orderUntil = "order_until"
    }

    /// "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM (Pacific Time)" for this item; nil when it isn't one of them.
    public func pickupWords(for itemId: String) -> String? {
        guard let text = items.first(where: { $0.catalogItemId == itemId })?.pickupText else { return nil }
        return "Pickup \(text)\(otherZone.map { " (\($0))" } ?? "")"
    }

    /// The shop's time zone, for somebody whose phone reads another clock then.
    public var otherZone: String? {
        StorefrontTime.otherZoneName(timezone, now: StorefrontTime.date(from ?? orderUntil) ?? Date())
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        from = c.lenient(String.self, forKey: .from)
        orderUntil = c.lenient(String.self, forKey: .orderUntil)
        timezone = c.lenient(String.self, forKey: .timezone)
        items = c.lossyList(Item.self, forKey: .items)
    }
}

// MARK: - The shop's side

/// What a shop sends to offer a batch, change the one that is open, or offer it again. Days and times are the shop's clock.
public struct ItemBatchBody: Encodable, Sendable, Hashable {
    /// "2027-01-02" and "09:00".
    public var pickupDay: String
    public var pickupFrom: String
    public var pickupUntil: String
    public var orderUntilDay: String
    public var orderUntilTime: String
    /// How many can be ordered from now on; nil leaves an open batch's count as it is.
    public var count: Int?
    /// For an open batch: how many were left when the shop looked, so that what was ordered since isn't given back.
    public var leftWas: Int?
    public var locationId: String?
    /// The same for a tap that is sent again.
    public var requestId: String?
    /// Looks only; nothing is saved.
    public var preview = false

    private enum CodingKeys: String, CodingKey {
        case count, preview, prompted
        case pickupDay = "pickup_day"
        case pickupFrom = "pickup_from"
        case pickupUntil = "pickup_until"
        case orderUntilDay = "order_until_day"
        case orderUntilTime = "order_until_time"
        case leftWas = "left_was"
        case locationId = "location_id"
        case requestId = "request_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(pickupDay, forKey: .pickupDay)
        try c.encode(pickupFrom, forKey: .pickupFrom)
        try c.encode(pickupUntil, forKey: .pickupUntil)
        try c.encode(orderUntilDay, forKey: .orderUntilDay)
        try c.encode(orderUntilTime, forKey: .orderUntilTime)
        try c.encodeIfPresent(count, forKey: .count)
        try c.encodeIfPresent(leftWas, forKey: .leftWas)
        try c.encodeIfPresent(locationId, forKey: .locationId)
        try c.encodeIfPresent(requestId, forKey: .requestId)
        // The shop came by itself: Pantopus didn't ask it to.
        try c.encode("none", forKey: .prompted)
        if preview { try c.encode(true, forKey: .preview) }
    }
}

/// `GET`, `POST` and `DELETE …/catalog/items/:itemId/batch`.
public struct ItemBatchResponse: Decodable, Sendable, Hashable {
    public struct Time: Decodable, Sendable, Hashable, Identifiable {
        public let startAt: String
        /// "9:00 AM – 10:00 AM".
        public let label: String

        public var id: String {
            startAt
        }

        private enum CodingKeys: String, CodingKey {
            case label
            case startAt = "start_at"
        }
    }

    public struct Note: Decodable, Sendable, Hashable, Identifiable {
        public let code: String
        public let text: String

        public var id: String {
            code
        }

        /// Said of every batch, whatever the shop does about it.
        public var isLimit: Bool {
            code == "checkout" || code == "last_moment"
        }

        /// While it stands, nobody can order the batch.
        public var isInTheWay: Bool {
            ["unpublished", "ordering_off", "paused", "stopped", "hidden", "uncounted", "no_times"].contains(code)
        }
    }

    /// As its customers read it.
    public struct Seen: Decodable, Sendable, Hashable {
        public let name: String
        public let priceCents: Int?
        public let lowStock: Bool?
        public let pickupLine: String?
        public let orderLine: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case priceCents = "price_cents"
            case lowStock = "low_stock"
            case pickupLine = "pickup_line"
            case orderLine = "order_line"
        }
    }

    /// Nil: the item has none.
    public let batch: ItemBatchDTO?
    public let item: BusinessCatalogManagedItemDTO
    public let ordered: Int
    public let orders: Int
    public let left: Int?
    public let pickupTimes: [Time]
    public let customersSee: Seen?
    public let notes: [Note]
    /// It is saved, and how it stands couldn't be read just now.
    public let isPartial: Bool

    private enum CodingKeys: String, CodingKey {
        case batch, item, ordered, orders, left, notes, partial
        case pickupTimes = "pickup_times"
        case customersSee = "customers_see"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        batch = c.lenient(ItemBatchDTO.self, forKey: .batch)
        item = try c.decode(BusinessCatalogManagedItemDTO.self, forKey: .item)
        ordered = c.lenient(Int.self, forKey: .ordered) ?? 0
        orders = c.lenient(Int.self, forKey: .orders) ?? 0
        left = c.lenient(Int.self, forKey: .left)
        pickupTimes = c.lossyList(Time.self, forKey: .pickupTimes)
        customersSee = c.lenient(Seen.self, forKey: .customersSee)
        notes = c.lossyList(Note.self, forKey: .notes)
        isPartial = c.lenient(Bool.self, forKey: .partial) ?? false
    }

    public var isBlocked: Bool {
        notes.contains(where: \.isInTheWay)
    }
}
