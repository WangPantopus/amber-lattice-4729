//
//  StorefrontDTOs.swift
//  Pantopus
//
//  A business's storefront (Wave D): what its public page says about ordering (`commerce`), what each catalog item
//  says about being bought, and the settings its own team keeps. Wire contract §1, §3 and §5.4. Every field on an
//  endpoint that existed before is optional: a server from before the storefront sends none of them, and the app is as
//  it was.
//

import Foundation

// MARK: - The public page

/// `commerce` on a business's public page (contract §3.1); nil from a server without storefronts.
public struct StorefrontCommerceDTO: Decodable, Sendable, Hashable {
    public let orderingEnabled: Bool
    public let pausedUntil: String?
    public let openForOrdersNow: Bool
    public let prepaidAvailable: Bool
    public let payAtPickupAvailable: Bool
    public let payAtPickupCapText: String?
    public let defaultPrepMinutes: Int?
    public let pickupInstructions: String?
    /// It can be ordered now and picked up on a later day, also while the shop is closed (Phase C1).
    public let scheduledPickup: Bool
    public let maxScheduleDays: Int?
    /// How long before a chosen time it has to be ordered.
    public let leadMinutes: Int?
    /// A card order is accepted, and charged, the moment it arrives: it can't be called off after that.
    public let acceptsAtOnce: Bool
    /// The items, or what of them can be ordered, couldn't be read this time: not a shop with nothing to sell.
    public let catalogUnread: Bool
    /// The shop brings orders out to the car, and where to park; nil while it doesn't.
    public let carParkAt: String?

    private enum CodingKeys: String, CodingKey {
        case carParkAt = "car_side_instructions"
        case scheduledPickup = "scheduled_pickup_enabled"
        case maxScheduleDays = "max_schedule_days"
        case leadMinutes = "min_schedule_lead_minutes"
        case acceptsAtOnce = "accepts_at_once"
        case catalogUnread = "catalog_unread"
        case orderingEnabled = "ordering_enabled"
        case pausedUntil = "paused_until"
        case openForOrdersNow = "open_for_orders_now"
        case prepaidAvailable = "prepaid_available"
        case payAtPickupAvailable = "pay_at_pickup_available"
        case payAtPickupCapText = "pay_at_pickup_cap_text"
        case defaultPrepMinutes = "default_prep_minutes"
        case pickupInstructions = "pickup_instructions"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        orderingEnabled = c.lenient(Bool.self, forKey: .orderingEnabled) ?? false
        pausedUntil = c.lenient(String.self, forKey: .pausedUntil)
        openForOrdersNow = c.lenient(Bool.self, forKey: .openForOrdersNow) ?? false
        prepaidAvailable = c.lenient(Bool.self, forKey: .prepaidAvailable) ?? false
        payAtPickupAvailable = c.lenient(Bool.self, forKey: .payAtPickupAvailable) ?? false
        payAtPickupCapText = c.lenient(String.self, forKey: .payAtPickupCapText)
        defaultPrepMinutes = c.lenient(Int.self, forKey: .defaultPrepMinutes)
        pickupInstructions = c.lenient(String.self, forKey: .pickupInstructions)
        scheduledPickup = c.lenient(Bool.self, forKey: .scheduledPickup) ?? false
        maxScheduleDays = c.lenient(Int.self, forKey: .maxScheduleDays)
        leadMinutes = c.lenient(Int.self, forKey: .leadMinutes)
        acceptsAtOnce = c.lenient(Bool.self, forKey: .acceptsAtOnce) ?? false
        catalogUnread = c.lenient(Bool.self, forKey: .catalogUnread) ?? false
        carParkAt = c.lenient(String.self, forKey: .carParkAt)
    }

    init(
        orderingEnabled: Bool,
        pausedUntil: String? = nil,
        openForOrdersNow: Bool = true,
        prepaidAvailable: Bool = true,
        payAtPickupAvailable: Bool = true,
        payAtPickupCapText: String? = nil,
        defaultPrepMinutes: Int? = nil,
        pickupInstructions: String? = nil,
        scheduledPickup: Bool = false,
        maxScheduleDays: Int? = nil,
        leadMinutes: Int? = nil,
        acceptsAtOnce: Bool = false,
        catalogUnread: Bool = false,
        carParkAt: String? = nil
    ) {
        self.carParkAt = carParkAt
        self.scheduledPickup = scheduledPickup
        self.maxScheduleDays = maxScheduleDays
        self.leadMinutes = leadMinutes
        self.acceptsAtOnce = acceptsAtOnce
        self.catalogUnread = catalogUnread
        self.orderingEnabled = orderingEnabled
        self.pausedUntil = pausedUntil
        self.openForOrdersNow = openForOrdersNow
        self.prepaidAvailable = prepaidAvailable
        self.payAtPickupAvailable = payAtPickupAvailable
        self.payAtPickupCapText = payAtPickupCapText
        self.defaultPrepMinutes = defaultPrepMinutes
        self.pickupInstructions = pickupInstructions
    }
}

/// One choice an item is made with ("Size", "Milk"): pick up to `maxSelect` of its options.
public struct StorefrontModifierGroupDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let required: Bool
    public let maxSelect: Int
    public let options: [Option]

    public struct Option: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let priceDeltaCents: Int
        /// This one is sold out, the rest of the item isn't. Nil when it can be had, and never sent with an item's form: the server
        /// keeps the mark where the form doesn't say.
        public var soldOut: Bool?

        public var isSoldOut: Bool {
            soldOut == true
        }

        private enum CodingKeys: String, CodingKey {
            case id, name
            case priceDeltaCents = "price_delta_cents"
            case soldOut = "sold_out"
        }

        public init(id: String, name: String, priceDeltaCents: Int = 0, soldOut: Bool? = nil) {
            self.id = id
            self.name = name
            self.priceDeltaCents = priceDeltaCents
            self.soldOut = soldOut
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = try c.decode(String.self, forKey: .name)
            priceDeltaCents = c.lenient(Int.self, forKey: .priceDeltaCents) ?? 0
            soldOut = c.lenient(Bool.self, forKey: .soldOut)
        }
    }

    /// What can be chosen now.
    public var left: [Option] {
        options.filter { !$0.isSoldOut }
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, required, options
        case maxSelect = "max_select"
    }

    public init(id: String, name: String, required: Bool = false, maxSelect: Int = 1, options: [Option]) {
        self.id = id
        self.name = name
        self.required = required
        self.maxSelect = maxSelect
        self.options = options
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        required = c.lenient(Bool.self, forKey: .required) ?? false
        maxSelect = max(1, c.lenient(Int.self, forKey: .maxSelect) ?? 1)
        options = c.lossyList(Option.self, forKey: .options)
    }
}

/// What a catalog item says about being bought, beside its existing fields (contract §3.1). How many are left is never
/// sent; only whether some are, and whether few are.
public struct StorefrontItemFieldsDTO: Decodable, Sendable, Hashable {
    public let categoryId: String?
    public let categoryName: String?
    public let isOrderable: Bool
    public let inStock: Bool
    public let lowStock: Bool
    /// The shop counted it by hand a while ago, and it may have run out since.
    public let stockUnsure: Bool
    /// Where orders are accepted right away, one with this waits for the shop.
    public let looksFirst: Bool
    public let prepMinutes: Int?
    public let modifiers: [StorefrontModifierGroupDTO]
    /// The locations it is sold at; nil is every one.
    public let soldAt: [String]?
    /// Its pickup window and last moment to order, where it is offered as a batch.
    public let batch: ItemBatchDTO?

    private enum CodingKeys: String, CodingKey {
        case modifiers, batch
        case soldAt = "sold_at_location_ids"
        case categoryId = "category_id"
        case categoryName = "category_name"
        case isOrderable = "is_orderable"
        case inStock = "in_stock"
        case lowStock = "low_stock"
        case stockUnsure = "stock_unsure"
        case looksFirst = "looks_first"
        case prepMinutes = "prep_minutes"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        categoryId = c.lenient(String.self, forKey: .categoryId)
        categoryName = c.lenient(String.self, forKey: .categoryName)
        isOrderable = c.lenient(Bool.self, forKey: .isOrderable) ?? false
        inStock = c.lenient(Bool.self, forKey: .inStock) ?? true
        lowStock = c.lenient(Bool.self, forKey: .lowStock) ?? false
        stockUnsure = c.lenient(Bool.self, forKey: .stockUnsure) ?? false
        looksFirst = c.lenient(Bool.self, forKey: .looksFirst) ?? false
        prepMinutes = c.lenient(Int.self, forKey: .prepMinutes)
        modifiers = c.lossyList(StorefrontModifierGroupDTO.self, forKey: .modifiers)
        soldAt = c.lenient([String].self, forKey: .soldAt)
        batch = c.lenient(ItemBatchDTO.self, forKey: .batch)
    }

    init(
        categoryId: String? = nil,
        categoryName: String? = nil,
        isOrderable: Bool = false,
        inStock: Bool = true,
        lowStock: Bool = false,
        stockUnsure: Bool = false,
        looksFirst: Bool = false,
        prepMinutes: Int? = nil,
        modifiers: [StorefrontModifierGroupDTO] = [],
        soldAt: [String]? = nil,
        batch: ItemBatchDTO? = nil
    ) {
        self.soldAt = soldAt
        self.batch = batch
        self.categoryId = categoryId
        self.categoryName = categoryName
        self.isOrderable = isOrderable
        self.inStock = inStock
        self.lowStock = lowStock
        self.stockUnsure = stockUnsure
        self.looksFirst = looksFirst
        self.prepMinutes = prepMinutes
        self.modifiers = modifiers
    }
}

// MARK: - The team's settings

/// `commerce_settings` on the dashboard and from `PATCH …/commerce-settings`. The text-alert number is there only for
/// someone who may change it.
public struct CommerceSettingsDTO: Decodable, Sendable, Hashable {
    public let orderingEnabled: Bool
    public let prepaidEnabled: Bool
    public let payAtPickupEnabled: Bool
    public let payAtPickupCapCents: Int
    public let defaultPrepMinutes: Int
    public let acceptTimeoutMinutes: Int
    public let taxRateBps: Int
    public let pickupInstructions: String?
    public let pauseOrdersUntil: String?
    public let autoAcceptPrepaid: Bool
    public let smsAlertEnabled: Bool
    /// This server can send the text at all.
    public let smsAlertAvailable: Bool
    public let smsAlertPhone: String?
    /// Stripe has turned on the business's charges and payouts, so card orders can be taken.
    public let payoutReady: Bool
    public let canEdit: Bool
    /// May also change what is charged: the tax, card orders and accepting them by themselves.
    public let canEditMoney: Bool
    public let canPause: Bool
    /// Ordering for later; nil from a server without it.
    public let scheduledPickup: ScheduledPickupSettings?
    /// "Stop getting requests like this", for tables; nil until somebody at the business has used it.
    public let tableRequestsOff: Bool?
    /// How many items on its page people can order; nil from a server that doesn't say.
    public let orderableItems: Int?
    /// Items with one price that could be, as soon as the owner says so.
    public let itemsToTurnOn: Int?
    /// Items whose sizes or colors have to be added first.
    public let itemsNeedingChoices: Int?
    /// Customers don't see the street (a business that works from a home). Nil from an older server.
    public let addressPrivate: Bool?
    /// What somebody must have confirmed to pay at pickup: `home` or `phone_or_home`. Nil from an older server.
    public let payAtPickupNeeds: String?
    /// The address of its public page, which an item's own link starts from; nil while it isn't published.
    public let pageURL: String?
    /// Orders are brought out to the car, and where to park; nil from a server without it.
    public let carSide: CarSideSettings?

    private enum CodingKeys: String, CodingKey {
        case pageURL = "page_url"
        case carSideOn = "car_side_enabled"
        case carParkAt = "car_side_instructions"
        case orderingEnabled = "ordering_enabled"
        case prepaidEnabled = "prepaid_enabled"
        case payAtPickupEnabled = "pay_at_pickup_enabled"
        case payAtPickupCapCents = "pay_at_pickup_cap_cents"
        case defaultPrepMinutes = "default_prep_minutes"
        case acceptTimeoutMinutes = "accept_timeout_minutes"
        case taxRateBps = "tax_rate_bps"
        case pickupInstructions = "pickup_instructions"
        case pauseOrdersUntil = "pause_orders_until"
        case autoAcceptPrepaid = "auto_accept_prepaid"
        case smsAlertEnabled = "sms_alert_enabled"
        case smsAlertAvailable = "sms_alert_available"
        case smsAlertPhone = "sms_alert_phone_e164"
        case payoutReady = "payout_ready"
        case canEdit = "can_edit"
        case canEditMoney = "can_edit_money"
        case canPause = "can_pause"
        case tableRequestsOff = "table_requests_off"
        case orderableItems = "orderable_items"
        case itemsToTurnOn = "items_to_turn_on"
        case itemsNeedingChoices = "items_needing_choices"
        case addressPrivate = "address_private"
        case payAtPickupNeeds = "pay_at_pickup_needs"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        orderingEnabled = c.lenient(Bool.self, forKey: .orderingEnabled) ?? false
        prepaidEnabled = c.lenient(Bool.self, forKey: .prepaidEnabled) ?? true
        payAtPickupEnabled = c.lenient(Bool.self, forKey: .payAtPickupEnabled) ?? true
        payAtPickupCapCents = c.lenient(Int.self, forKey: .payAtPickupCapCents) ?? 5000
        defaultPrepMinutes = c.lenient(Int.self, forKey: .defaultPrepMinutes) ?? 15
        acceptTimeoutMinutes = c.lenient(Int.self, forKey: .acceptTimeoutMinutes) ?? 15
        taxRateBps = c.lenient(Int.self, forKey: .taxRateBps) ?? 0
        pickupInstructions = c.lenient(String.self, forKey: .pickupInstructions)
        pauseOrdersUntil = c.lenient(String.self, forKey: .pauseOrdersUntil)
        autoAcceptPrepaid = c.lenient(Bool.self, forKey: .autoAcceptPrepaid) ?? false
        smsAlertEnabled = c.lenient(Bool.self, forKey: .smsAlertEnabled) ?? false
        smsAlertAvailable = c.lenient(Bool.self, forKey: .smsAlertAvailable) ?? false
        smsAlertPhone = c.lenient(String.self, forKey: .smsAlertPhone)
        payoutReady = c.lenient(Bool.self, forKey: .payoutReady) ?? false
        canEdit = c.lenient(Bool.self, forKey: .canEdit) ?? false
        canEditMoney = c.lenient(Bool.self, forKey: .canEditMoney) ?? false
        canPause = c.lenient(Bool.self, forKey: .canPause) ?? false
        scheduledPickup = try ScheduledPickupSettings(decoder.container(keyedBy: ScheduledPickupSettings.CodingKeys.self))
        tableRequestsOff = c.lenient(Bool.self, forKey: .tableRequestsOff)
        orderableItems = c.lenient(Int.self, forKey: .orderableItems)
        itemsToTurnOn = c.lenient(Int.self, forKey: .itemsToTurnOn)
        itemsNeedingChoices = c.lenient(Int.self, forKey: .itemsNeedingChoices)
        addressPrivate = c.lenient(Bool.self, forKey: .addressPrivate)
        payAtPickupNeeds = c.lenient(String.self, forKey: .payAtPickupNeeds)
        pageURL = c.lenient(String.self, forKey: .pageURL)
        carSide = c.lenient(Bool.self, forKey: .carSideOn).map {
            CarSideSettings(isOn: $0, parkAt: c.lenient(String.self, forKey: .carParkAt) ?? "")
        }
    }

    /// Orders are paused right now: when they come back, or nil when they aren't paused.
    public func pausedUntil(now: Date = Date()) -> Date? {
        StorefrontTime.date(pauseOrdersUntil).flatMap { $0 > now ? $0 : nil }
    }
}

/// A partial change to the settings: only what is set is sent. `pause` is the server's own shorthand.
public struct CommerceSettingsPatch: Encodable, Sendable, Hashable {
    public enum Pause: Sendable, Hashable {
        case minutes(Int)
        case restOfDay
        /// Take orders again now.
        case resume
    }

    public var orderingEnabled: Bool?
    public var prepaidEnabled: Bool?
    public var payAtPickupEnabled: Bool?
    public var payAtPickupCapCents: Int?
    public var defaultPrepMinutes: Int?
    public var acceptTimeoutMinutes: Int?
    public var taxRateBps: Int?
    /// An empty string clears it.
    public var pickupInstructions: String?
    public var autoAcceptPrepaid: Bool?
    public var smsAlertEnabled: Bool?
    /// An empty string clears it.
    public var smsAlertPhone: String?
    public var pause: Pause?
    public var scheduledPickup: ScheduleChange?
    public var tableRequestsOff: Bool?
    public var carSideOn: Bool?
    /// An empty string clears it.
    public var carParkAt: String?

    /// Ordering for later as it was and as it should be: only the difference is sent.
    public struct ScheduleChange: Sendable, Hashable {
        let from: ScheduledPickupSettings
        let to: ScheduledPickupSettings
    }

    public init() {}

    public static func pausing(_ pause: Pause) -> CommerceSettingsPatch {
        var patch = CommerceSettingsPatch()
        patch.pause = pause
        return patch
    }

    private enum CodingKeys: String, CodingKey {
        case orderingEnabled = "ordering_enabled"
        case prepaidEnabled = "prepaid_enabled"
        case payAtPickupEnabled = "pay_at_pickup_enabled"
        case payAtPickupCapCents = "pay_at_pickup_cap_cents"
        case defaultPrepMinutes = "default_prep_minutes"
        case acceptTimeoutMinutes = "accept_timeout_minutes"
        case taxRateBps = "tax_rate_bps"
        case pickupInstructions = "pickup_instructions"
        case autoAcceptPrepaid = "auto_accept_prepaid"
        case smsAlertEnabled = "sms_alert_enabled"
        case smsAlertPhone = "sms_alert_phone_e164"
        case pauseMinutes = "pause_minutes"
        case tableRequestsOff = "table_requests_off"
        case carSideOn = "car_side_enabled"
        case carParkAt = "car_side_instructions"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(orderingEnabled, forKey: .orderingEnabled)
        try c.encodeIfPresent(prepaidEnabled, forKey: .prepaidEnabled)
        try c.encodeIfPresent(payAtPickupEnabled, forKey: .payAtPickupEnabled)
        try c.encodeIfPresent(payAtPickupCapCents, forKey: .payAtPickupCapCents)
        try c.encodeIfPresent(defaultPrepMinutes, forKey: .defaultPrepMinutes)
        try c.encodeIfPresent(acceptTimeoutMinutes, forKey: .acceptTimeoutMinutes)
        try c.encodeIfPresent(taxRateBps, forKey: .taxRateBps)
        try c.encodeIfPresent(autoAcceptPrepaid, forKey: .autoAcceptPrepaid)
        try c.encodeIfPresent(smsAlertEnabled, forKey: .smsAlertEnabled)
        try c.encodeIfPresent(tableRequestsOff, forKey: .tableRequestsOff)
        try c.encodeIfPresent(carSideOn, forKey: .carSideOn)
        try encodeClearable(carParkAt, forKey: .carParkAt, in: &c)
        try encodeClearable(pickupInstructions, forKey: .pickupInstructions, in: &c)
        try encodeClearable(smsAlertPhone, forKey: .smsAlertPhone, in: &c)
        if let scheduledPickup { try scheduledPickup.to.encodeChanges(from: scheduledPickup.from, to: encoder) }
        switch pause {
        case let .minutes(minutes): try c.encode(minutes, forKey: .pauseMinutes)
        case .restOfDay: try c.encode("rest_of_day", forKey: .pauseMinutes)
        case .resume: try c.encode(0, forKey: .pauseMinutes)
        case nil: break
        }
    }

    private func encodeClearable(
        _ value: String?,
        forKey key: CodingKeys,
        in container: inout KeyedEncodingContainer<CodingKeys>
    ) throws {
        guard let value else { return }
        if value.isEmpty { try container.encodeNil(forKey: key) } else { try container.encode(value, forKey: key) }
    }
}

// MARK: - Time

/// The server's times (`2026-12-19T18:25:00.000Z`, with or without the fraction) and how the app says them.
public enum StorefrontTime {
    public static func date(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let whole = ISO8601DateFormatter()
        if let date = whole.date(from: raw) { return date }
        whole.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return whole.date(from: raw)
    }

    /// "10:20 AM", on the phone's clock, or on the clock of `zone` (where the business is).
    public static func clock(_ date: Date, in zone: TimeZone? = nil) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        if let zone { style.timeZone = zone }
        return date.formatted(style)
    }

    /// The name of that time zone ("Eastern Time") when the phone's clock reads differently there; nil when it reads
    /// the same, or the zone isn't known.
    public static func otherZoneName(_ identifier: String?, now: Date = Date()) -> String? {
        guard let zone = identifier.flatMap(TimeZone.init(identifier:)),
              zone.secondsFromGMT(for: now) != TimeZone.current.secondsFromGMT(for: now) else { return nil }
        return zone.localizedName(for: .generic, locale: .current)
    }

    /// When a paused shop is back: "at 2:30 PM" today, "tomorrow at 9:00 AM", "Monday at 9:00 AM".
    public static func backWords(
        _ date: Date,
        now: Date = Date(),
        calendar: Calendar = .current,
        in zone: TimeZone? = nil
    ) -> String {
        var calendar = calendar
        if let zone { calendar.timeZone = zone }
        if calendar.isDate(date, inSameDayAs: now) { return "at \(clock(date, in: zone))" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) {
            return "tomorrow at \(clock(date, in: zone))"
        }
        var weekday = Date.FormatStyle.dateTime.weekday(.wide)
        if let zone { weekday.timeZone = zone }
        return "\(date.formatted(weekday)) at \(clock(date, in: zone))"
    }
}
