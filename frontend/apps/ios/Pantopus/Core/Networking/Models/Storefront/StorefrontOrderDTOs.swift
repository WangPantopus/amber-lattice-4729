//
//  StorefrontOrderDTOs.swift
//  Pantopus
//
//  A storefront order as its buyer sees it, and the buyer's own list (Wave D, wire contract §5.3 and addendum O3 to
//  O5). `StorefrontOrderCore` is the part the business reads too.
//

import Foundation

// MARK: - The order

public enum StorefrontOrderStatus: String, Sendable, Hashable, Decodable {
    case pendingPayment = "pending_payment"
    case placed
    case accepted
    case preparing
    case ready
    case completed
    case declined
    case cancelled
    case expired
    case noShow = "no_show"
    /// A state from a newer server.
    case other

    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = StorefrontOrderStatus(rawValue: raw) ?? .other
    }

    /// Still on its way: it may change without the person doing anything.
    public var isOpen: Bool {
        switch self {
        case .pendingPayment, .placed, .accepted, .preparing, .ready, .other: true
        case .completed, .declined, .cancelled, .expired, .noShow: false
        }
    }
}

/// Where an order's money stands.
public enum StorefrontPaymentState: String, Sendable, Hashable, Decodable {
    /// Prepaid, and the card hasn't been held yet.
    case unpaid
    /// Held, not charged.
    case authorized
    case paid
    case partiallyRefunded = "partially_refunded"
    case refunded
    /// The hold was let go: nothing was charged.
    case released
    /// It ended, and the hold isn't gone for certain yet.
    case releasing
    case dueAtPickup = "due_at_pickup"
    case collectedAtPickup = "collected_at_pickup"
    case notCollected = "not_collected"
    case other

    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = StorefrontPaymentState(rawValue: raw) ?? .other
    }
}

/// One line of an order, the same for the buyer and the business.
public struct StorefrontOrderLineDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let catalogItemId: String?
    public let name: String
    public let quantity: Int
    public let unitPriceCents: Int
    /// "16 oz, Oat milk".
    public let modifiersSummary: String?
    /// What it was made with, to put it in the bag again.
    public let modifiers: [StorefrontPreviewDTO.Modifier]
    public let lineTotalText: String?
    public let itemNote: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, quantity
        case catalogItemId = "catalog_item_id"
        case unitPriceCents = "unit_price_cents"
        case modifiersSummary = "modifiers_summary"
        case modifiers = "selected_modifiers"
        case lineTotalText = "line_total_text"
        case itemNote = "item_note"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        catalogItemId = c.lenient(String.self, forKey: .catalogItemId)
        name = try c.decode(String.self, forKey: .name)
        quantity = c.lenient(Int.self, forKey: .quantity) ?? 1
        unitPriceCents = c.lenient(Int.self, forKey: .unitPriceCents) ?? 0
        modifiersSummary = c.lenient(String.self, forKey: .modifiersSummary)
        modifiers = c.lossyList(StorefrontPreviewDTO.Modifier.self, forKey: .modifiers)
        lineTotalText = c.lenient(String.self, forKey: .lineTotalText)
        itemNote = c.lenient(String.self, forKey: .itemNote)
    }
}

/// What both sides read of an order: where it stands, its lines and its money.
public struct StorefrontOrderCore: Decodable, Sendable, Hashable {
    public let id: String
    /// "P-104": what is said at the counter.
    public let orderNumber: String
    public let status: StorefrontOrderStatus
    public let paymentMode: StorefrontPaymentMode
    public let items: [StorefrontOrderLineDTO]
    public let subtotalText: String?
    public let discountCents: Int
    public let discountText: String?
    public let taxCents: Int
    public let taxText: String?
    public let tipCents: Int
    public let tipText: String?
    public let totalCents: Int
    public let totalText: String
    /// What a row says of the money: what came back, or that nothing was charged; the total on an older server.
    public let amountText: String
    public let prepMinutes: Int?
    public let readyByAt: String?
    public let acceptDeadlineAt: String?
    public let placedAt: String?
    public let acceptedAt: String?
    public let readyAt: String?
    public let completedAt: String?
    public let createdAt: String?
    public let customerNote: String?
    public let declineReason: String?
    public let paymentState: StorefrontPaymentState
    /// "Card authorized", "Pay at pickup": the server's words for the money.
    public let paymentStateText: String?
    /// "Waiting for Sunrise Bakery to accept".
    public let statusText: String?
    /// Nil where this copy of the order doesn't say: a live message, or somebody who may not see the money. That isn't 0.
    public let refundedCentsSaid: Int?
    public let refundedText: String?
    /// When it is picked up, for an order for later; nil for one as soon as possible.
    public let scheduledForAt: String?
    /// "Sun, Dec 20 · 9:00 AM – 9:15 AM", where the business is.
    public let scheduledPickupText: String?
    /// Where the business is ("America/New_York"): the pickup time's words are on that clock. Nil for an order as soon
    /// as possible, and from an older server.
    public let pickupTimezone: String?
    /// What came off is a punch card's reward, not a coupon.
    public let usedReward: Bool
    /// It ended without a pickup: what became of the card, the gift card and the reward that paid for it, as it stands now, in the
    /// words of its notice. Nil otherwise, and from an older server.
    public let endedText: String?
    /// What a gift card paid of it; nil on an order without one.
    public let giftCard: OrderGiftCardDTO?
    /// What the buyer's own card pays, beside the gift card; nil from an older server, where that is the total.
    public let amountDueCents: Int?
    public let amountDueText: String?
    /// Handed over with the customer's four digits, never with a tap. False from an older server.
    public let needsPickupCode: Bool
    /// Nobody typed its code or marked it for a day, so the clock closed it: no word on whether it was picked up.
    public let isUnconfirmed: Bool
    /// The shop brings it, and where it is; nil for one that is picked up.
    public let delivery: OrderDeliveryDTO?
    /// The shop ships it, and where it is; nil for any other order. Never beside `delivery`.
    public let shipping: OrderShippingDTO?
    public let fulfillment: OrderFulfillmentDTO?

    /// Picked up at the shop: neither brought nor shipped.
    public var isPickup: Bool {
        delivery == nil && shipping == nil
    }

    /// What isn't in it, for one the shop brings or ships.
    public var leftOut: [OrderDeliveryDTO.LeftOut] {
        delivery?.leftOut ?? shipping?.leftOut ?? []
    }

    /// Where one the shop brings or ships stands, as this app names it.
    public var sentState: String? {
        delivery?.state.rawValue ?? shipping?.state.rawValue
    }

    /// How many steps one the shop brings or ships has taken.
    public var stepRev: Int? {
        delivery?.rev ?? shipping?.rev
    }

    /// How many of a line are still to be had: what was left out of it isn't.
    public func left(of line: StorefrontOrderLineDTO) -> Int {
        max(0, line.quantity - leftOut.flatMap(\.items).filter { $0.lineId == line.id }.reduce(0) { $0 + $1.quantity })
    }

    /// Nothing of it is on the buyer's own card: a gift card, or a reward, covers it.
    public var needsNoCard: Bool {
        paymentMode == .prepaid && amountDueCents == 0
    }

    public var refundedCents: Int {
        refundedCentsSaid ?? 0
    }

    private enum CodingKeys: String, CodingKey {
        case id, status, items, delivery, shipping, fulfillment
        case scheduledForAt = "scheduled_for_at"
        case scheduledPickupText = "scheduled_pickup_text"
        case pickupTimezone = "pickup_timezone"
        case usedReward = "loyalty_reward_applied"
        case endedText = "ended_text"
        case giftCard = "gift_card"
        case amountDueCents = "amount_due_cents"
        case amountDueText = "amount_due_text"
        case needsPickupCode = "pickup_code_required"
        case pickupProof = "pickup_proof"
        case paymentState = "payment_state"
        case paymentStateText = "payment_state_text"
        case statusText = "status_text"
        case refundedCents = "refunded_cents"
        case refundedText = "refunded_text"
        case orderNumber = "order_number"
        case paymentMode = "payment_mode"
        case subtotalText = "subtotal_text"
        case discountCents = "discount_cents"
        case discountText = "discount_text"
        case taxCents = "tax_cents"
        case taxText = "tax_text"
        case tipCents = "tip_cents"
        case tipText = "tip_text"
        case totalCents = "total_cents"
        case totalText = "total_text"
        case amountText = "amount_text"
        case prepMinutes = "prep_minutes"
        case readyByAt = "ready_by_at"
        case acceptDeadlineAt = "accept_deadline_at"
        case placedAt = "placed_at"
        case acceptedAt = "accepted_at"
        case readyAt = "ready_at"
        case completedAt = "completed_at"
        case createdAt = "created_at"
        case customerNote = "customer_note"
        case declineReason = "decline_reason"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        orderNumber = try c.decode(String.self, forKey: .orderNumber)
        status = try c.decode(StorefrontOrderStatus.self, forKey: .status)
        paymentMode = c.lenient(StorefrontPaymentMode.self, forKey: .paymentMode) ?? .prepaid
        items = c.lossyList(StorefrontOrderLineDTO.self, forKey: .items)
        subtotalText = c.lenient(String.self, forKey: .subtotalText)
        discountCents = c.lenient(Int.self, forKey: .discountCents) ?? 0
        discountText = c.lenient(String.self, forKey: .discountText)
        taxCents = c.lenient(Int.self, forKey: .taxCents) ?? 0
        taxText = c.lenient(String.self, forKey: .taxText)
        tipCents = c.lenient(Int.self, forKey: .tipCents) ?? 0
        tipText = c.lenient(String.self, forKey: .tipText)
        totalCents = try c.decode(Int.self, forKey: .totalCents)
        totalText = try c.decode(String.self, forKey: .totalText)
        amountText = c.lenient(String.self, forKey: .amountText) ?? totalText
        prepMinutes = c.lenient(Int.self, forKey: .prepMinutes)
        readyByAt = c.lenient(String.self, forKey: .readyByAt)
        acceptDeadlineAt = c.lenient(String.self, forKey: .acceptDeadlineAt)
        placedAt = c.lenient(String.self, forKey: .placedAt)
        acceptedAt = c.lenient(String.self, forKey: .acceptedAt)
        readyAt = c.lenient(String.self, forKey: .readyAt)
        completedAt = c.lenient(String.self, forKey: .completedAt)
        createdAt = c.lenient(String.self, forKey: .createdAt)
        customerNote = c.lenient(String.self, forKey: .customerNote)
        declineReason = c.lenient(String.self, forKey: .declineReason)
        paymentState = c.lenient(StorefrontPaymentState.self, forKey: .paymentState) ?? .other
        paymentStateText = c.lenient(String.self, forKey: .paymentStateText)
        statusText = c.lenient(String.self, forKey: .statusText)
        refundedCentsSaid = c.lenient(Int.self, forKey: .refundedCents)
        refundedText = c.lenient(String.self, forKey: .refundedText)
        scheduledForAt = c.lenient(String.self, forKey: .scheduledForAt)
        scheduledPickupText = c.lenient(String.self, forKey: .scheduledPickupText)
        pickupTimezone = c.lenient(String.self, forKey: .pickupTimezone)
        usedReward = c.lenient(Bool.self, forKey: .usedReward) ?? false
        endedText = c.lenient(String.self, forKey: .endedText)
        giftCard = c.lenient(OrderGiftCardDTO.self, forKey: .giftCard)
        amountDueCents = c.lenient(Int.self, forKey: .amountDueCents)
        amountDueText = c.lenient(String.self, forKey: .amountDueText)
        needsPickupCode = c.lenient(Bool.self, forKey: .needsPickupCode) ?? false
        isUnconfirmed = c.lenient(String.self, forKey: .pickupProof) == "unconfirmed"
        delivery = c.lenient(OrderDeliveryDTO.self, forKey: .delivery)
        shipping = c.lenient(OrderShippingDTO.self, forKey: .shipping)
        fulfillment = c.lenient(OrderFulfillmentDTO.self, forKey: .fulfillment)
    }
}

/// An order as its buyer sees it.
@dynamicMemberLookup
public struct StorefrontOrderDTO: Decodable, Sendable, Hashable, Identifiable {
    public let core: StorefrontOrderCore
    public let business: Business
    public let canCancel: Bool
    /// What can be reviewed now; nil when nothing can.
    public let review: EligibleReviewDTO?
    /// What its card on the Lock Screen says; nil for one never sent, and from an older server.
    public let card: LiveCardDTO<OrderActivityAttributes.ContentState>?
    /// "Something was wrong": what can be done and how it stands; nil when there is nothing (`order_help`).
    public let help: OrderHelpDTO?
    /// Sending something back: the shop's rule and how a return stands; nil while the shop said nothing.
    public let returns: OrderReturnsDTO?
    /// "Paid with Visa ending 4242", once the card was charged.
    public let paidWith: String?
    /// "Picked up at 7:42 AM · $6.25", or that nobody marked it.
    public let receiptLine: String?
    /// The bank sent a refund back: shown in place of the one "Refunded" line.
    public let refund: ReturnedRefundDTO?
    /// The four digits to say at the counter, once it is ready. Only on the order's own read: never kept, logged or put in a notice.
    public let pickupCode: String?
    /// The shop brings it out to the car, and whether they said they are there. Only while it is open.
    public let carSide: OrderCarSideDTO?

    public var id: String {
        core.id
    }

    public subscript<Value>(dynamicMember path: KeyPath<StorefrontOrderCore, Value>) -> Value {
        core[keyPath: path]
    }

    public struct Business: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
        public let username: String?
        public let logoURL: String?
        public let address: String?
        public let latitude: Double?
        public let longitude: Double?
        public let pickupInstructions: String?

        private enum CodingKeys: String, CodingKey {
            case id, name, username, latitude, longitude
            case logoURL = "logo_url"
            case address = "location_address"
            case pickupInstructions = "pickup_instructions"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = c.lenient(String.self, forKey: .name) ?? "Business"
            username = c.lenient(String.self, forKey: .username)
            logoURL = c.lenient(String.self, forKey: .logoURL)
            address = c.lenient(String.self, forKey: .address)
            latitude = c.lenient(Double.self, forKey: .latitude)
            longitude = c.lenient(Double.self, forKey: .longitude)
            pickupInstructions = c.lenient(String.self, forKey: .pickupInstructions)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case business, review, card, help, refund, returns
        case carSide = "car_side"
        case pickupCode = "pickup_code"
        case paidWith = "paid_with"
        case receiptLine = "receipt_line"
        case canCancel = "can_cancel"
        case canReview = "can_review"
    }

    public init(from decoder: any Decoder) throws {
        core = try StorefrontOrderCore(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        business = try c.decode(Business.self, forKey: .business)
        canCancel = c.lenient(Bool.self, forKey: .canCancel) ?? false
        review = c.lenient(Bool.self, forKey: .canReview) == true ? c.lenient(EligibleReviewDTO.self, forKey: .review) : nil
        card = c.lenient(LiveCardDTO<OrderActivityAttributes.ContentState>.self, forKey: .card)
        help = c.lenient(OrderHelpDTO.self, forKey: .help)
        returns = c.lenient(OrderReturnsDTO.self, forKey: .returns)
        paidWith = c.lenient(String.self, forKey: .paidWith)
        receiptLine = c.lenient(String.self, forKey: .receiptLine)
        refund = c.lenient(ReturnedRefundDTO.self, forKey: .refund)
        carSide = c.lenient(OrderCarSideDTO.self, forKey: .carSide)
        pickupCode = c.lenient(String.self, forKey: .pickupCode)
    }
}

/// `{ order }` from every buyer route.
public struct StorefrontOrderResponse: Decodable, Sendable, Hashable {
    public let order: StorefrontOrderDTO
}

/// `GET /api/orders/mine`, newest first; a checkout nobody finished paying is never in it.
public struct MyStorefrontOrdersResponse: Decodable, Sendable, Hashable {
    public let orders: [StorefrontOrderDTO]
    public let nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case orders
        case nextCursor = "next_cursor"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        orders = c.lossyList(StorefrontOrderDTO.self, forKey: .orders)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
    }
}

/// `order:status` on the buyer's own socket room: something changed, so the order is read again.
public struct StorefrontOrderSignal: Decodable, Sendable, Hashable {
    public let orderId: String

    private enum CodingKeys: String, CodingKey {
        case orderId = "order_id"
    }
}
