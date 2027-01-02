//
//  ShippingSettingsDTOs.swift
//  Pantopus
//
//  A shop's shipping, as its team sets it: `shipping` in the ordering settings, and what a big item costs on top.
//

import Foundation

/// `shipping` of the settings. What was never saved carries a number to start with and stands in `unset`; what isn't right
/// as saved is nil and stands in `wrong`.
public struct ShippingSettingsDTO: Decodable, Sendable, Hashable {
    public let enabled: Bool
    public let feeCents: Int?
    public let freeFromCents: Int?
    public let leavesWithinDays: Int?
    /// "WA": it ships within the shop's own state.
    public let state: String?
    /// Of the items people can order, how many the shop ships.
    public var items: DeliverySettingsDTO.Items?
    public let canChooseItems: Bool
    public let unset: Set<String>
    public let wrong: Set<String>
    /// Whether customers can have something shipped now.
    public var ships: Bool
    public var canTurnOn: Bool
    /// Why it can't be turned on; while it is on, why customers can't get it. In words.
    public var whyNot: String?

    private enum CodingKeys: String, CodingKey {
        case enabled, state, items, unset, wrong, ships
        case feeCents = "fee_cents"
        case freeFromCents = "free_from_cents"
        case leavesWithinDays = "leaves_within_days"
        case canChooseItems = "can_choose_items"
        case canTurnOn = "can_turn_on"
        case whyNot = "why_not"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.lenient(Bool.self, forKey: .enabled) ?? false
        feeCents = c.lenient(Int.self, forKey: .feeCents)
        freeFromCents = c.lenient(Int.self, forKey: .freeFromCents)
        leavesWithinDays = c.lenient(Int.self, forKey: .leavesWithinDays)
        state = c.lenient(String.self, forKey: .state)
        items = c.lenient(DeliverySettingsDTO.Items.self, forKey: .items)
        canChooseItems = c.lenient(Bool.self, forKey: .canChooseItems) ?? false
        unset = Set(c.lossyList(String.self, forKey: .unset))
        wrong = Set(c.lossyList(String.self, forKey: .wrong))
        ships = c.lenient(Bool.self, forKey: .ships) ?? false
        canTurnOn = c.lenient(Bool.self, forKey: .canTurnOn) ?? false
        whyNot = c.lenient(String.self, forKey: .whyNot)
    }

    /// These settings with where the shop stands now: which items it ships, and what is in the way.
    func with(standing now: ShippingSettingsDTO) -> ShippingSettingsDTO {
        var next = self
        (next.items, next.ships, next.canTurnOn, next.whyNot) = (now.items, now.ships, now.canTurnOn, now.whyNot)
        return next
    }
}

/// `{ commerce_settings }` with its `shipping`: nil from a server without it, or where it couldn't be read.
public struct ShippingSettingsResponse: Decodable, Sendable, Hashable {
    public let settings: CommerceSettingsDTO
    public let shipping: ShippingSettingsDTO?

    private enum CodingKeys: String, CodingKey {
        case settings = "commerce_settings"
    }

    private struct Holder: Decodable {
        let shipping: ShippingSettingsDTO?

        private enum CodingKeys: String, CodingKey {
            case shipping
        }

        init(from decoder: any Decoder) throws {
            shipping = try decoder.container(keyedBy: CodingKeys.self).lenient(ShippingSettingsDTO.self, forKey: .shipping)
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        settings = try c.decode(CommerceSettingsDTO.self, forKey: .settings)
        shipping = c.lenient(Holder.self, forKey: .settings)?.shipping
    }
}

/// `{ shipping: … }` for the settings' `PATCH`: only what is set is sent, and "never free" as null.
public struct ShippingSettingsPatch: Encodable, Sendable, Hashable {
    public var enabled: Bool?
    public var feeCents: Int?
    public var freeFrom: DeliveryLimit?
    public var leavesWithinDays: Int?

    public init() {}

    private enum Outer: String, CodingKey {
        case shipping
    }

    private enum CodingKeys: String, CodingKey {
        case enabled
        case feeCents = "fee_cents"
        case freeFrom = "free_from_cents"
        case leavesWithinDays = "leaves_within_days"
    }

    public func encode(to encoder: any Encoder) throws {
        var outer = encoder.container(keyedBy: Outer.self)
        var c = outer.nestedContainer(keyedBy: CodingKeys.self, forKey: .shipping)
        try c.encodeIfPresent(enabled, forKey: .enabled)
        try c.encodeIfPresent(feeCents, forKey: .feeCents)
        switch freeFrom {
        case nil: break
        case .off: try c.encodeNil(forKey: .freeFrom)
        case let .cents(cents): try c.encode(cents, forKey: .freeFrom)
        }
        try c.encodeIfPresent(leavesWithinDays, forKey: .leavesWithinDays)
    }
}

/// `PATCH …/catalog/items/:itemId/big-item`: what one of it costs to ship on top, or null for nothing of its own.
public struct BigItemChange: Encodable, Sendable, Hashable {
    public let bigItemCents: Int?

    private enum CodingKeys: String, CodingKey {
        case bigItemCents = "big_item_cents"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        // Null has to be sent: it takes the charge off.
        try c.encode(bigItemCents, forKey: .bigItemCents)
    }
}

public struct BigItemResponse: Decodable, Sendable, Hashable {
    public let bigItemCents: Int?

    private enum CodingKeys: String, CodingKey {
        case bigItemCents = "big_item_cents"
    }
}
