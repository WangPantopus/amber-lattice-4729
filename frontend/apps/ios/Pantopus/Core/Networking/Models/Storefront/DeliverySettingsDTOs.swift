//
//  DeliverySettingsDTOs.swift
//  Pantopus
//
//  A shop's own delivery, as its team sets it: `delivery` in the ordering settings, one example order with amounts that
//  aren't saved yet, and which items the shop brings.
//

import Foundation

/// A day the shop delivers, and between when: 0 is Sunday; "11:00" to "13:00".
public struct DeliveryHoursDTO: Codable, Sendable, Hashable {
    public let day: Int
    public var from: String
    public var to: String
}

/// `delivery` of the settings. What was never saved carries a number to start with and stands in `unset`; what isn't right
/// as saved is nil and stands in `wrong`.
public struct DeliverySettingsDTO: Decodable, Sendable, Hashable {
    /// Of the items people can order, how many the shop brings, or (in its shipping settings) ships.
    public struct Items: Decodable, Sendable, Hashable {
        public let brought: Int
        public let orderable: Int

        private enum CodingKeys: String, CodingKey {
            case brought, shipped, orderable
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            brought = try c.lenient(Int.self, forKey: .brought) ?? c.decode(Int.self, forKey: .shipped)
            orderable = try c.decode(Int.self, forKey: .orderable)
        }
    }

    public let enabled: Bool
    public let feeCents: Int?
    public let freeFromCents: Int?
    public let minOrderCents: Int?
    public let maxMiles: Int?
    public let times: [DeliveryHoursDTO]
    public let noticeMinutes: Int?
    public let seal: Bool
    /// A server that knows no seal doesn't offer it.
    public let knowsSeal: Bool
    public var items: Items?
    public let canChooseItems: Bool
    public let unset: Set<String>
    public let wrong: Set<String>
    /// Whether customers can have something delivered now.
    public var delivers: Bool
    public var canTurnOn: Bool
    /// Why it can't be turned on; while it is on, why customers can't get it. In words.
    public var whyNot: String?

    private enum CodingKeys: String, CodingKey {
        case enabled, times, seal, items, unset, wrong, delivers
        case feeCents = "fee_cents"
        case freeFromCents = "free_from_cents"
        case minOrderCents = "min_order_cents"
        case maxMiles = "max_miles"
        case noticeMinutes = "notice_minutes"
        case canChooseItems = "can_choose_items"
        case canTurnOn = "can_turn_on"
        case whyNot = "why_not"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.lenient(Bool.self, forKey: .enabled) ?? false
        feeCents = c.lenient(Int.self, forKey: .feeCents)
        freeFromCents = c.lenient(Int.self, forKey: .freeFromCents)
        minOrderCents = c.lenient(Int.self, forKey: .minOrderCents)
        maxMiles = c.lenient(Int.self, forKey: .maxMiles)
        times = c.lossyList(DeliveryHoursDTO.self, forKey: .times)
        noticeMinutes = c.lenient(Int.self, forKey: .noticeMinutes)
        seal = c.lenient(Bool.self, forKey: .seal) ?? false
        knowsSeal = c.contains(.seal)
        items = c.lenient(Items.self, forKey: .items)
        canChooseItems = c.lenient(Bool.self, forKey: .canChooseItems) ?? false
        unset = Set(c.lossyList(String.self, forKey: .unset))
        wrong = Set(c.lossyList(String.self, forKey: .wrong))
        delivers = c.lenient(Bool.self, forKey: .delivers) ?? false
        canTurnOn = c.lenient(Bool.self, forKey: .canTurnOn) ?? false
        whyNot = c.lenient(String.self, forKey: .whyNot)
    }

    /// These settings with where the shop stands now: which items it brings, and what is in the way.
    func with(standing now: DeliverySettingsDTO) -> DeliverySettingsDTO {
        var next = self
        (next.items, next.delivers, next.canTurnOn, next.whyNot) = (now.items, now.delivers, now.canTurnOn, now.whyNot)
        return next
    }
}

/// `{ commerce_settings }` with its `delivery`: nil from a server without it, or where it couldn't be read.
public struct DeliverySettingsResponse: Decodable, Sendable, Hashable {
    public let settings: CommerceSettingsDTO
    public let delivery: DeliverySettingsDTO?

    private enum CodingKeys: String, CodingKey {
        case settings = "commerce_settings"
    }

    private struct Holder: Decodable {
        let delivery: DeliverySettingsDTO?

        private enum CodingKeys: String, CodingKey {
            case delivery
        }

        init(from decoder: any Decoder) throws {
            delivery = try decoder.container(keyedBy: CodingKeys.self).lenient(DeliverySettingsDTO.self, forKey: .delivery)
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        settings = try c.decode(CommerceSettingsDTO.self, forKey: .settings)
        delivery = c.lenient(Holder.self, forKey: .settings)?.delivery
    }
}

/// An amount that may also be none: never free, no smallest order.
public enum DeliveryLimit: Sendable, Hashable {
    case off
    case cents(Int)

    /// As the example's query says it.
    var queryValue: String {
        switch self {
        case .off: "none"
        case let .cents(cents): String(cents)
        }
    }
}

/// `{ delivery: … }` for the settings' `PATCH`: only what is set is sent, and "none" as null.
public struct DeliverySettingsPatch: Encodable, Sendable, Hashable {
    public var enabled: Bool?
    public var feeCents: Int?
    public var freeFrom: DeliveryLimit?
    public var minOrder: DeliveryLimit?
    public var maxMiles: Int?
    public var times: [DeliveryHoursDTO]?
    public var noticeMinutes: Int?
    public var seal: Bool?

    public init() {}

    private enum Outer: String, CodingKey {
        case delivery
    }

    private enum CodingKeys: String, CodingKey {
        case enabled, times, seal
        case feeCents = "fee_cents"
        case freeFrom = "free_from_cents"
        case minOrder = "min_order_cents"
        case maxMiles = "max_miles"
        case noticeMinutes = "notice_minutes"
    }

    public func encode(to encoder: any Encoder) throws {
        var outer = encoder.container(keyedBy: Outer.self)
        var c = outer.nestedContainer(keyedBy: CodingKeys.self, forKey: .delivery)
        try c.encodeIfPresent(enabled, forKey: .enabled)
        try c.encodeIfPresent(feeCents, forKey: .feeCents)
        for (limit, key) in [(freeFrom, CodingKeys.freeFrom), (minOrder, .minOrder)] {
            switch limit {
            case nil: break
            case .off: try c.encodeNil(forKey: key)
            case let .cents(cents): try c.encode(cents, forKey: key)
            }
        }
        try c.encodeIfPresent(maxMiles, forKey: .maxMiles)
        try c.encodeIfPresent(times, forKey: .times)
        try c.encodeIfPresent(noticeMinutes, forKey: .noticeMinutes)
        try c.encodeIfPresent(seal, forKey: .seal)
    }
}

/// `{ example }`: one example order with settings that aren't saved yet. Every amount is the server's, in words.
public struct DeliveryExampleResponse: Decodable, Sendable, Hashable {
    public let example: DeliveryExampleDTO
}

public struct DeliveryExampleDTO: Decodable, Sendable, Hashable {
    public struct Rows: Decodable, Sendable, Hashable {
        public let itemsText: String
        public let offerText: String?
        /// The fee of the way that was asked about: delivery, or shipping.
        public let deliveryText: String
        public let customerPaysText: String

        private enum CodingKeys: String, CodingKey {
            case itemsText = "items_text"
            case offerText = "offer_text"
            case deliveryText = "delivery_text"
            case shippingText = "shipping_text"
            case customerPaysText = "customer_pays_text"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            itemsText = try c.decode(String.self, forKey: .itemsText)
            offerText = c.lenient(String.self, forKey: .offerText)
            deliveryText = try c.lenient(String.self, forKey: .deliveryText) ?? c.decode(String.self, forKey: .shippingText)
            customerPaysText = try c.decode(String.self, forKey: .customerPaysText)
        }
    }

    /// Only for somebody who may see what the shop keeps.
    public struct Keeps: Decodable, Sendable, Hashable {
        public let pantopusLabel: String
        public let pantopusText: String
        public let cardText: String
        public let youKeepText: String
        public let deliveryNote: String
        public let broughtNote: String?

        private enum CodingKeys: String, CodingKey {
            case pantopusLabel = "pantopus_label"
            case pantopusText = "pantopus_text"
            case cardText = "card_text"
            case youKeepText = "you_keep_text"
            case deliveryNote = "delivery_note"
            case shippingNote = "shipping_note"
            case broughtNote = "brought_note"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            pantopusLabel = try c.decode(String.self, forKey: .pantopusLabel)
            pantopusText = try c.decode(String.self, forKey: .pantopusText)
            cardText = try c.decode(String.self, forKey: .cardText)
            youKeepText = try c.decode(String.self, forKey: .youKeepText)
            deliveryNote = try c.lenient(String.self, forKey: .deliveryNote) ?? c.decode(String.self, forKey: .shippingNote)
            broughtNote = c.lenient(String.self, forKey: .broughtNote)
        }
    }

    public let offerText: String
    public let countsText: String
    public let isFree: Bool
    public let verdict: String
    public let note: String?
    /// Nil for an order that is too small to be brought.
    public let rows: Rows?
    public let keeps: Keeps?

    private enum CodingKeys: String, CodingKey {
        case verdict, note, rows, keeps
        case offerText = "offer_text"
        case countsText = "counts_text"
        case isFree = "free"
    }
}

/// `POST …/catalog/items/brought`: `add` from now on, `remove` not any more, at most 500 each.
public struct BroughtItemsChange: Encodable, Sendable, Hashable {
    public let add: [String]
    public let remove: [String]
}

/// `items` is nil when they couldn't be counted.
public struct BroughtItemsResponse: Decodable, Sendable, Hashable {
    public let updated: Int
    public let items: DeliverySettingsDTO.Items?
}
