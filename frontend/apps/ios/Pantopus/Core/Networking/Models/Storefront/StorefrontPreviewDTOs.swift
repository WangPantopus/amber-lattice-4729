//
//  StorefrontPreviewDTOs.swift
//  Pantopus
//
//  A bag sent to be priced and then ordered (Wave D, wire contract §5.1 and §5.2), and what the server answers. Every
//  amount is the server's; the app never adds one up.
//

import Foundation

// MARK: - Asking for a price, and ordering

public enum StorefrontPaymentMode: String, Codable, Sendable, Hashable {
    /// By card or Apple Pay, held now and charged when the business accepts.
    case prepaid
    /// At the counter.
    case payAtPickup = "pay_at_pickup"
}

/// One line of the bag, as it is sent.
public struct StorefrontOrderLineBody: Encodable, Sendable, Hashable {
    public let catalogItemId: String
    public let quantity: Int
    public let modifierOptionIds: [String]
    public let itemNote: String?

    private enum CodingKeys: String, CodingKey {
        case quantity
        case catalogItemId = "catalog_item_id"
        case modifierOptionIds = "modifier_option_ids"
        case itemNote = "item_note"
    }
}

/// `POST /api/businesses/:id/orders/preview`, and with the keys at the end `POST …/orders`.
public struct StorefrontOrderBody: Encodable, Sendable, Hashable {
    public var locationId: String?
    public var paymentMode: StorefrontPaymentMode
    public var items: [StorefrontOrderLineBody]
    public var tipCents: Int
    public var couponCode: String?
    public var offerDeliveryId: String?
    /// Where the buyer found the business (`StorefrontWayIn`), for its fee and its Insights.
    public var wayIn: String?
    /// The server's word that it showed them the business that way, one a place (`ShownMarks`).
    public var originMarks: [String]?
    /// The pickup time as `pickup-slots` gave it; nil orders for now.
    public var scheduledForAt: String?
    public var pickupWindowEndAt: String?
    /// Use a reward from the business's punch card; never sent with a coupon.
    public var appliesReward: Bool?
    /// A gift card on the person's account; it pays after tax and tip.
    public var giftCardId: String?
    /// Asking for a price only: what a suggested bag was shown with, so the server says when that changed.
    public var seenTotalCents: Int?

    // Placing the order only.
    public var clientRequestId: String?
    public var expectedTotalCents: Int?
    /// With a gift card on the bag: what the buyer was last shown their own card pays. Another amount is refused.
    public var expectedDueCents: Int?
    public var customerNote: String?
    /// Brought out to the car.
    public var toCar = false
    /// Brought to their home, and where that is once they chose it.
    public var delivers = false
    /// Shipped there by a carrier instead of brought: then `delivers` is true too, and no time goes with it.
    public var ships = false
    public var address: DeliveryAddressBody?

    public init(
        locationId: String? = nil,
        paymentMode: StorefrontPaymentMode,
        items: [StorefrontOrderLineBody],
        tipCents: Int = 0,
        couponCode: String? = nil,
        offerDeliveryId: String? = nil,
        wayIn: String? = nil,
        scheduledForAt: String? = nil,
        pickupWindowEndAt: String? = nil,
        appliesReward: Bool? = nil,
        giftCardId: String? = nil
    ) {
        self.locationId = locationId
        self.paymentMode = paymentMode
        self.items = items
        self.tipCents = tipCents
        self.couponCode = couponCode
        self.offerDeliveryId = offerDeliveryId
        self.wayIn = wayIn
        self.scheduledForAt = scheduledForAt
        self.pickupWindowEndAt = pickupWindowEndAt
        self.appliesReward = appliesReward
        self.giftCardId = giftCardId
    }

    private enum CodingKeys: String, CodingKey {
        case items
        case locationId = "location_id"
        case fulfillmentMode = "fulfillment_mode"
        case paymentMode = "payment_mode"
        case tipCents = "tip_cents"
        case couponCode = "coupon_code"
        case offerDeliveryId = "offer_delivery_id"
        case wayIn = "way_in"
        case originMarks = "origin_mark"
        case scheduledForAt = "scheduled_for_at"
        case pickupWindowEndAt = "pickup_window_end_at"
        case appliesReward = "apply_loyalty_reward"
        case giftCardId = "gift_card_id"
        case seenTotalCents = "seen_total_cents"
        case clientRequestId = "client_request_id"
        case expectedTotalCents = "expected_total_cents"
        case expectedDueCents = "expected_amount_due_cents"
        case customerNote = "customer_note"
        case address
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(locationId, forKey: .locationId)
        let sent = ships ? "shipping" : "local_delivery"
        try c.encode(delivers ? sent : toCar ? "curbside" : "pickup", forKey: .fulfillmentMode)
        if delivers { try c.encodeIfPresent(address, forKey: .address) }
        try c.encode(paymentMode, forKey: .paymentMode)
        try c.encode(items, forKey: .items)
        try c.encode(tipCents, forKey: .tipCents)
        try c.encodeIfPresent(couponCode, forKey: .couponCode)
        try c.encodeIfPresent(offerDeliveryId, forKey: .offerDeliveryId)
        try c.encodeIfPresent(wayIn, forKey: .wayIn)
        try c.encodeIfPresent(originMarks, forKey: .originMarks)
        try c.encodeIfPresent(scheduledForAt, forKey: .scheduledForAt)
        try c.encodeIfPresent(pickupWindowEndAt, forKey: .pickupWindowEndAt)
        try c.encodeIfPresent(appliesReward, forKey: .appliesReward)
        try c.encodeIfPresent(giftCardId, forKey: .giftCardId)
        try c.encodeIfPresent(seenTotalCents, forKey: .seenTotalCents)
        try c.encodeIfPresent(clientRequestId, forKey: .clientRequestId)
        try c.encodeIfPresent(expectedTotalCents, forKey: .expectedTotalCents)
        try c.encodeIfPresent(expectedDueCents, forKey: .expectedDueCents)
        try c.encodeIfPresent(customerNote, forKey: .customerNote)
    }
}

/// The bag as the server prices it now (contract §5.1).
public struct StorefrontPreviewDTO: Decodable, Sendable, Hashable {
    public let valid: Bool
    public let storeOpenNow: Bool
    public let estimatedPrepMinutes: Int?
    public let pickupInstructions: String?
    public let modes: Modes
    public let items: [Line]
    public let coupon: Coupon?
    public let subtotalCents: Int
    public let subtotalText: String
    public let discountCents: Int
    public let discountText: String?
    public let taxCents: Int
    public let taxText: String?
    public let tipCents: Int
    public let tipText: String?
    public let totalCents: Int
    public let totalText: String
    public let warnings: [Warning]
    /// "Sun, Dec 20 · 9:00 AM – 9:15 AM", for a pickup time the server took.
    public let scheduledPickupText: String?
    /// The business's punch card and what it does for this order; nil while it has none.
    public let loyalty: LoyaltyPreviewDTO?
    /// Gift cards are on for this person: the bag takes one.
    public let offersGiftCards: Bool
    public let giftCard: GiftCardPreviewDTO?
    /// What the buyer's own card is charged once a gift card has paid its part; nil from an older server, where that is
    /// the total.
    public let amountDueCents: Int?
    public let amountDueText: String?
    /// Nothing is left to pay by card: no card is asked for.
    public let needsCard: Bool
    /// For a bag Pantopus suggested: "Your ginger bowl is $13.90 now", and until when it can be canceled.
    public let changed: Changed?
    public let cancelLine: String?
    /// What happens with their money, until when the shop answers and whether they can cancel. Nil from an older server.
    public let beforeYouPay: BeforeYouPay?
    /// Only while a batch is in the bag: when all of it can be picked up.
    public let pickupWindow: PickupWindowDTO?
    /// Only for a bag that is to be brought.
    public let fulfillment: BagFulfillmentDTO?
    /// Only at a shop that brings orders: picking this bag up, and having it brought.
    public let ways: [FulfillmentOptionDTO]

    public struct BeforeYouPay: Decodable, Sendable, Hashable {
        /// Beside the bag's button.
        public let bag: String
    }

    public struct Changed: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    public struct Modes: Decodable, Sendable, Hashable {
        public let prepaid: Bool
        public let payAtPickup: Bool
        public let capCents: Int?
        public let capText: String?
        public let eligible: Bool
        public let ineligibleReason: String?

        private enum CodingKeys: String, CodingKey {
            case prepaid
            case payAtPickup = "pay_at_pickup"
            case capCents = "pay_at_pickup_cap_cents"
            case capText = "pay_at_pickup_cap_text"
            case eligible = "pay_at_pickup_eligible"
            case ineligibleReason = "pay_at_pickup_ineligible_reason"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            prepaid = c.lenient(Bool.self, forKey: .prepaid) ?? false
            payAtPickup = c.lenient(Bool.self, forKey: .payAtPickup) ?? false
            capCents = c.lenient(Int.self, forKey: .capCents)
            capText = c.lenient(String.self, forKey: .capText)
            eligible = c.lenient(Bool.self, forKey: .eligible) ?? false
            ineligibleReason = c.lenient(String.self, forKey: .ineligibleReason)
        }
    }

    public struct Line: Decodable, Sendable, Hashable {
        public let catalogItemId: String
        public let name: String
        public let quantity: Int
        public let unitPriceCents: Int
        public let modifiersCents: Int
        public let modifiers: [Modifier]
        public let lineTotalText: String?
        public let inStock: Bool

        private enum CodingKeys: String, CodingKey {
            case name, quantity
            case catalogItemId = "catalog_item_id"
            case unitPriceCents = "unit_price_cents"
            case modifiersCents = "modifiers_cents"
            case modifiers = "selected_modifiers"
            case lineTotalText = "line_total_text"
            case inStock = "in_stock"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            catalogItemId = try c.decode(String.self, forKey: .catalogItemId)
            name = c.lenient(String.self, forKey: .name) ?? ""
            quantity = c.lenient(Int.self, forKey: .quantity) ?? 1
            unitPriceCents = c.lenient(Int.self, forKey: .unitPriceCents) ?? 0
            modifiersCents = c.lenient(Int.self, forKey: .modifiersCents) ?? 0
            modifiers = c.lossyList(Modifier.self, forKey: .modifiers)
            lineTotalText = c.lenient(String.self, forKey: .lineTotalText)
            inStock = c.lenient(Bool.self, forKey: .inStock) ?? true
        }
    }

    public struct Modifier: Decodable, Sendable, Hashable {
        public let optionId: String
        public let optionName: String
        public let priceDeltaCents: Int

        private enum CodingKeys: String, CodingKey {
            case optionId = "option_id"
            case optionName = "option_name"
            case priceDeltaCents = "price_delta_cents"
        }
    }

    public struct Coupon: Decodable, Sendable, Hashable {
        public let applied: Bool
        public let offerDeliveryId: String?
        public let label: String?
        public let error: String?
        /// `prepaid_only`, `min_purchase`, `expired` … when it didn't go on.
        public let reason: String?

        private enum CodingKeys: String, CodingKey {
            case applied, label, error, reason
            case offerDeliveryId = "offer_delivery_id"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            applied = c.lenient(Bool.self, forKey: .applied) ?? false
            offerDeliveryId = c.lenient(String.self, forKey: .offerDeliveryId)
            label = c.lenient(String.self, forKey: .label)
            error = c.lenient(String.self, forKey: .error)
            reason = c.lenient(String.self, forKey: .reason)
        }
    }

    /// The shop's rule for sending this bag back; nil while it hasn't chosen.
    public let returns: ReturnRuleDTO?

    private enum CodingKeys: String, CodingKey {
        case valid, items, coupon, warnings, returns
        case storeOpenNow = "store_open_now"
        case estimatedPrepMinutes = "estimated_prep_minutes"
        case pickupInstructions = "pickup_instructions"
        case modes = "payment_modes_available"
        case subtotalCents = "subtotal_cents"
        case subtotalText = "subtotal_text"
        case discountCents = "discount_cents"
        case discountText = "discount_text"
        case taxCents = "tax_cents"
        case taxText = "tax_text"
        case tipCents = "tip_cents"
        case tipText = "tip_text"
        case totalCents = "total_cents"
        case totalText = "total_text"
        case scheduledPickupText = "scheduled_pickup_text"
        case loyalty
        case giftCard = "gift_card"
        case amountDueCents = "amount_due_cents"
        case amountDueText = "amount_due_text"
        case needsCard = "payment_required"
        case changed
        case cancelLine = "cancel_line"
        case beforeYouPay = "before_you_pay"
        case pickupWindow = "pickup_window"
        case fulfillment
        case ways = "fulfillment_options"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        valid = c.lenient(Bool.self, forKey: .valid) ?? false
        storeOpenNow = c.lenient(Bool.self, forKey: .storeOpenNow) ?? false
        estimatedPrepMinutes = c.lenient(Int.self, forKey: .estimatedPrepMinutes)
        pickupInstructions = c.lenient(String.self, forKey: .pickupInstructions)
        modes = try c.decode(Modes.self, forKey: .modes)
        items = c.lossyList(Line.self, forKey: .items)
        coupon = c.lenient(Coupon.self, forKey: .coupon)
        subtotalCents = try c.decode(Int.self, forKey: .subtotalCents)
        subtotalText = try c.decode(String.self, forKey: .subtotalText)
        discountCents = c.lenient(Int.self, forKey: .discountCents) ?? 0
        discountText = c.lenient(String.self, forKey: .discountText)
        taxCents = c.lenient(Int.self, forKey: .taxCents) ?? 0
        taxText = c.lenient(String.self, forKey: .taxText)
        tipCents = c.lenient(Int.self, forKey: .tipCents) ?? 0
        tipText = c.lenient(String.self, forKey: .tipText)
        totalCents = try c.decode(Int.self, forKey: .totalCents)
        totalText = try c.decode(String.self, forKey: .totalText)
        warnings = c.lossyList(Warning.self, forKey: .warnings)
        scheduledPickupText = c.lenient(String.self, forKey: .scheduledPickupText)
        loyalty = c.lenient(LoyaltyPreviewDTO.self, forKey: .loyalty)
        offersGiftCards = c.contains(.giftCard)
        giftCard = c.lenient(GiftCardPreviewDTO.self, forKey: .giftCard)
        amountDueCents = c.lenient(Int.self, forKey: .amountDueCents)
        amountDueText = c.lenient(String.self, forKey: .amountDueText)
        needsCard = c.lenient(Bool.self, forKey: .needsCard) ?? true
        changed = c.lenient(Changed.self, forKey: .changed)
        cancelLine = c.lenient(String.self, forKey: .cancelLine)
        beforeYouPay = c.lenient(BeforeYouPay.self, forKey: .beforeYouPay)
        pickupWindow = c.lenient(PickupWindowDTO.self, forKey: .pickupWindow)
        fulfillment = c.lenient(BagFulfillmentDTO.self, forKey: .fulfillment)
        ways = c.lossyList(FulfillmentOptionDTO.self, forKey: .ways)
        returns = c.lenient(ReturnRuleDTO.self, forKey: .returns)
    }

    /// Why the bag can't be ordered as it is, as `POST …/orders` would refuse it (contract §2's codes).
    public struct Warning: Decodable, Sendable, Hashable {
        public let code: String
        public let message: String
        public let details: StorefrontRefusalDetails?

        private enum CodingKeys: String, CodingKey {
            case code, message, details
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            code = try c.decode(String.self, forKey: .code)
            message = c.lenient(String.self, forKey: .message) ?? ""
            details = c.lenient(StorefrontRefusalDetails.self, forKey: .details)
        }
    }
}

/// `201` from `POST …/orders`, or `200` when the same request is sent again (contract §5.2). `payment` is there for a
/// prepaid order whose card hasn't been asked for yet.
public struct StorefrontOrderPlacedResponse: Decodable, Sendable, Hashable {
    public let order: StorefrontOrderDTO
    public let payment: Payment?

    public struct Payment: Decodable, Sendable, Hashable {
        public let clientSecret: String
        public let ephemeralKey: String?
        public let customerId: String?
        public let publishableKey: String?

        private enum CodingKeys: String, CodingKey {
            case clientSecret = "payment_intent_client_secret"
            case ephemeralKey = "ephemeral_key_secret"
            case customerId = "stripe_customer_id"
            case publishableKey = "publishable_key"
        }
    }
}
