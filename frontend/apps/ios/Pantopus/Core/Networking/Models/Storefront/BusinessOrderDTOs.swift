//
//  BusinessOrderDTOs.swift
//  Pantopus
//
//  Storefront orders as the business's team sees them (Wave D, wire contract §5.3 and §5.4). The customer is a first
//  name and what the team needs at the counter; never a last name, an address, an email or a phone.
//

import Foundation

/// An order in the business's queue.
@dynamicMemberLookup
public struct BusinessOrderDTO: Decodable, Sendable, Hashable, Identifiable {
    public let core: StorefrontOrderCore
    public let customer: Customer
    /// The member holds `finance.manage` and the order was paid by card.
    public let canRefund: Bool
    public let externalSync: ExternalSync?
    /// What this member may do with it now. A socket event's order is made for the whole room, so it never offers a
    /// refund: the order is read on its own for that.
    public let allowedActions: Set<Action>
    /// From when an order nobody picked up may be called a no-show.
    public let noShowAvailableAt: String?
    /// When an order for later has to be started.
    public let startPrepAt: String?
    /// Which location it is picked up at ("Downtown, Camas"), for a business with several.
    public let pickupPlace: String?
    /// Accepted for later, and nothing to do for it yet.
    public let isHeldForLater: Bool
    /// The punch-card reward the customer used on it, for a member who may refund. Not on a socket event's order.
    public let rewardBack: RewardBack?
    /// The customer asked for the money back, or left a note; for a member who may refund.
    public let refundAsk: OrderRefundAskDTO?
    /// Something the customer sends back, for a member who may refund.
    public let orderReturn: ShopOrderReturnDTO?
    /// "The bank sent back $3.00 of Maya's refund. Pantopus is repaying it, so don't refund it again."
    public let returnedNote: String?
    /// Until when it can't be handed over, after five wrong codes.
    public let pickupCodeLockedUntil: String?
    /// It goes out to a car; nil for one picked up inside.
    public let carSide: TicketCarSideDTO?

    public enum Action: String, Sendable, Hashable {
        case accept, decline, preparing, ready, completed, cancel, refund
        case noShow = "no_show"
        /// For an order with a pickup code: the counter's money, and the handover itself.
        case recordPayment = "record_payment"
        case removePayment = "remove_payment"
        case handOver = "hand_over"
        // One the shop brings.
        case deliveryLeave = "delivery_leave"
        case deliveryHandOn = "delivery_hand_on"
        case deliveryDone = "delivery_done"
        case deliveryBack = "delivery_back"
        case deliveryCollected = "delivery_collected"
        case deliveryLeaveOut = "delivery_leave_out"
        // One the shop ships. Leaving something out is `deliveryLeaveOut` there too.
        case shippingShip = "shipping_ship"
        case shippingNumber = "shipping_number"
        case shippingSaid = "shipping_said"
        case shippingBack = "shipping_back"
        case shippingLost = "shipping_lost"
    }

    public func allows(_ action: Action) -> Bool {
        allowedActions.contains(action)
    }

    public var id: String {
        core.id
    }

    public subscript<Value>(dynamicMember path: KeyPath<StorefrontOrderCore, Value>) -> Value {
        core[keyPath: path]
    }

    /// "Give their $5 reward back too", and what that means: for a refund of all that can still go back.
    public struct RewardBack: Decodable, Sendable, Hashable {
        public let title: String
        public let text: String
        /// False once the reward has run out.
        public let canGive: Bool
        /// A refund of less leaves something paid, and the line out.
        public let allBackCents: Int

        private enum CodingKeys: String, CodingKey {
            case title, text
            case canGive = "can_give"
            case allBackCents = "all_back_cents"
        }
    }

    public struct Customer: Decodable, Sendable, Hashable {
        public let firstName: String
        public let isGuest: Bool
        public let isVerifiedHome: Bool
        public let pastOrders: Int

        private enum CodingKeys: String, CodingKey {
            case firstName = "first_name"
            case isGuest = "is_guest"
            case isVerifiedHome = "verified_home"
            case pastOrders = "past_orders_count"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let name = c.lenient(String.self, forKey: .firstName)?.trimmingCharacters(in: .whitespacesAndNewlines)
            firstName = name.flatMap { $0.isEmpty ? nil : $0 } ?? "Customer"
            isGuest = c.lenient(Bool.self, forKey: .isGuest) ?? false
            isVerifiedHome = c.lenient(Bool.self, forKey: .isVerifiedHome) ?? false
            pastOrders = c.lenient(Int.self, forKey: .pastOrders) ?? 0
        }
    }

    /// The copy sent to the shop's own till; nil when none was.
    public struct ExternalSync: Decodable, Sendable, Hashable {
        public let provider: String
        public let externalOrderId: String?
        public let error: String?
        /// The order ended, and somebody has to cancel it in the register too.
        public let todo: String?

        private enum CodingKeys: String, CodingKey {
            case provider, error, todo
            case externalOrderId = "external_order_id"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case customer
        case canRefund = "can_refund"
        case externalSync = "external_sync"
        case allowedActions = "allowed_actions"
        case noShowAvailableAt = "no_show_available_at"
        case startPrepAt = "start_prep_at"
        case pickupPlace = "pickup_place"
        case isHeldForLater = "scheduled_hold"
        case rewardBack = "reward_back"
        case refundAsk = "refund_ask"
        case orderReturn = "order_return"
        case returnedNote = "returned_note"
        case pickupCodeLockedUntil = "pickup_code_locked_until"
        case carSide = "car_side"
    }

    public init(from decoder: any Decoder) throws {
        core = try StorefrontOrderCore(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        customer = try c.decode(Customer.self, forKey: .customer)
        canRefund = c.lenient(Bool.self, forKey: .canRefund) ?? false
        externalSync = c.lenient(ExternalSync.self, forKey: .externalSync)
        allowedActions = Set((c.lenient([String].self, forKey: .allowedActions) ?? []).compactMap(Action.init(rawValue:)))
        noShowAvailableAt = c.lenient(String.self, forKey: .noShowAvailableAt)
        startPrepAt = c.lenient(String.self, forKey: .startPrepAt)
        pickupPlace = c.lenient(String.self, forKey: .pickupPlace)
        isHeldForLater = c.lenient(Bool.self, forKey: .isHeldForLater) ?? false
        rewardBack = c.lenient(RewardBack.self, forKey: .rewardBack)
        refundAsk = c.lenient(OrderRefundAskDTO.self, forKey: .refundAsk)
        orderReturn = c.lenient(ShopOrderReturnDTO.self, forKey: .orderReturn)
        returnedNote = c.lenient(String.self, forKey: .returnedNote)
        pickupCodeLockedUntil = c.lenient(String.self, forKey: .pickupCodeLockedUntil)
        carSide = c.lenient(TicketCarSideDTO.self, forKey: .carSide)
    }
}

/// The queue's tabs, as the list route names them.
public enum BusinessOrdersTab: String, CaseIterable, Sendable, Hashable {
    case placed
    /// Orders for later (Phase C1), from a server that takes them.
    case scheduled
    case inProgress = "in_progress"
    case ready
    /// Left the shop to be brought, or came back from it.
    case onTheWay = "on_the_way"
    case completed
    /// What waits for the shop's answer about money, whatever stage the order is in (`order_help`).
    case refundAsks = "refund_asks"
    /// Returns the shop has something to do for.
    case returnAsks = "return_asks"

    /// Not one of the stages an order goes through.
    var isApart: Bool {
        self == .completed || self == .refundAsks || self == .returnAsks
    }
}

/// `GET /api/businesses/:id/orders?status=`.
public struct BusinessOrdersResponse: Decodable, Sendable, Hashable {
    public let orders: [BusinessOrderDTO]
    public let counts: Counts?
    public let nextCursor: String?
    public let settings: CommerceSettingsDTO?
    public let serverTime: String?

    public struct Counts: Decodable, Sendable, Hashable {
        public let placed: Int
        public let inProgress: Int
        public let ready: Int
        /// Nil from a server without orders for later.
        public let scheduled: Int?
        /// Nil for someone who may not refund, and with the switch off.
        public let refundAsks: Int?
        public let returnAsks: Int?

        private enum CodingKeys: String, CodingKey {
            case placed, ready, scheduled
            case refundAsks = "refund_asks"
            case returnAsks = "return_asks"
            case inProgress = "in_progress"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            placed = c.lenientCount(forKey: .placed) ?? 0
            inProgress = c.lenientCount(forKey: .inProgress) ?? 0
            ready = c.lenientCount(forKey: .ready) ?? 0
            scheduled = c.lenientCount(forKey: .scheduled)
            refundAsks = c.lenientCount(forKey: .refundAsks)
            returnAsks = c.lenientCount(forKey: .returnAsks)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case orders, counts
        case nextCursor = "next_cursor"
        case settings = "commerce_settings"
        case serverTime = "server_time"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        orders = c.lossyList(BusinessOrderDTO.self, forKey: .orders)
        counts = c.lenient(Counts.self, forKey: .counts)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
        settings = c.lenient(CommerceSettingsDTO.self, forKey: .settings)
        serverTime = c.lenient(String.self, forKey: .serverTime)
    }
}

/// `business:orders:join`'s ack.
public struct BusinessOrdersRoomAck: Decodable, Sendable {
    public let ok: Bool
}

/// `{ order }` from a queue action; after a pickup paid at the counter, whether to offer card checkout.
public struct BusinessOrderResponse: Decodable, Sendable, Hashable {
    public let order: BusinessOrderDTO
    public let showsStripeUnlock: Bool
    /// After a refund: what went back, and how much of it onto the gift card.
    public let refund: Refund?

    public struct Refund: Decodable, Sendable, Hashable {
        public let amountCents: Int
        /// Nil on an order no gift card paid for.
        public let giftCardCents: Int?

        private enum CodingKeys: String, CodingKey {
            case amountCents = "amount_cents"
            case giftCard = "gift_card"
        }

        private enum GiftKeys: String, CodingKey {
            case creditedCents = "credited_cents"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            amountCents = try c.decode(Int.self, forKey: .amountCents)
            giftCardCents = (try? c.nestedContainer(keyedBy: GiftKeys.self, forKey: .giftCard))
                .flatMap { try? $0.decode(Int.self, forKey: .creditedCents) }
        }

        /// All of it went back onto the gift card: no bank is involved.
        public var isAllOnGiftCard: Bool {
            giftCardCents.map { $0 >= amountCents } ?? false
        }
    }

    private enum CodingKeys: String, CodingKey {
        case order, refund
        case showsStripeUnlock = "show_stripe_unlock_prompt"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        order = try c.decode(BusinessOrderDTO.self, forKey: .order)
        showsStripeUnlock = c.lenient(Bool.self, forKey: .showsStripeUnlock) ?? false
        refund = c.lenient(Refund.self, forKey: .refund)
    }
}

/// `business:order:new` and `business:order:updated` on the business's orders room.
public struct BusinessOrderSignal: Decodable, Sendable, Hashable {
    public let order: BusinessOrderDTO
    public let pendingOrders: Int?

    private enum CodingKeys: String, CodingKey {
        case order
        case pendingOrders = "pending_orders_count"
    }
}

public struct BusinessOrderAcceptBody: Encodable, Sendable, Hashable {
    public let prepMinutes: Int?

    private enum CodingKeys: String, CodingKey {
        case prepMinutes = "prep_minutes"
    }
}

public struct BusinessOrderStatusBody: Encodable, Sendable, Hashable {
    public enum Status: String, Encodable, Sendable, Hashable {
        case preparing, ready, completed
        case noShow = "no_show"
    }

    public let status: Status
}

public struct BusinessOrderHandOverBody: Encodable, Sendable, Hashable {
    public let code: String
}

public struct BusinessOrderCounterPaymentBody: Encodable, Sendable, Hashable {
    public let paid: Bool
}

public enum BusinessOrderDeclineReason: String, Encodable, CaseIterable, Sendable, Hashable {
    case soldOut = "sold_out"
    case tooBusy = "too_busy"
    case closingSoon = "closing_soon"
    case other
}

public struct BusinessOrderDeclineBody: Encodable, Sendable, Hashable {
    public let reason: BusinessOrderDeclineReason
    public let note: String?
    /// The items to stop selling along with it.
    public let soldOutItemIds: [String]?

    private enum CodingKeys: String, CodingKey {
        case reason, note
        case soldOutItemIds = "sold_out_item_ids"
    }
}

public struct BusinessOrderRefundBody: Encodable, Sendable, Hashable {
    /// Nil gives all of it back.
    public let amountCents: Int?
    public let note: String?
    public let clientRequestId: String
    /// The request it answers; nil for the shop's own refund.
    public let askId: String?
    /// The order's `refunded_cents` as the page showed it: nothing goes back when somebody refunded meanwhile.
    public let expectedRefundedCents: Int?
    /// Whether the reward the customer used comes back too; nil where nobody was asked.
    public let giveRewardBack: Bool?

    private enum CodingKeys: String, CodingKey {
        case note
        case giveRewardBack = "give_reward_back"
        case askId = "ask_id"
        case expectedRefundedCents = "expected_refunded_cents"
        case amountCents = "amount_cents"
        case clientRequestId = "client_request_id"
    }
}

/// `{ item }` from the sold-out switch: only what changed is read.
public struct CatalogItemStockResponse: Decodable, Sendable, Hashable {
    public let item: Item

    public struct Item: Decodable, Sendable, Hashable {
        public let id: String
        public let inStock: Bool
        public let stockQuantity: Int?
        public let trackInventory: Bool?
        /// Its choices, as they are marked now; nil from an older server.
        public let modifiers: [StorefrontModifierGroupDTO]?
        /// Only when each size is counted.
        public let optionCounts: CatalogOptionCounts?

        private enum CodingKeys: String, CodingKey {
            case id, modifiers
            case inStock = "in_stock"
            case stockQuantity = "stock_quantity"
            case trackInventory = "track_inventory"
            case optionCounts = "option_counts"
        }
    }
}

public struct CatalogItemStockBody: Encodable, Sendable, Hashable {
    public let inStock: Bool
    /// Only this size or extra; nil is the whole item.
    public let option: Option?
    /// How many there are, typed in or said to be still right; nil leaves the count.
    public var stockQuantity: Int?
    /// The number they saw: the server refuses (409 `COUNT_CHANGED`) when something was sold since.
    public var seenQuantity: Int?

    public init(inStock: Bool, option: Option? = nil, stockQuantity: Int? = nil, seenQuantity: Int? = nil) {
        self.inStock = inStock
        self.option = option
        self.stockQuantity = stockQuantity
        self.seenQuantity = seenQuantity
    }

    public struct Option: Encodable, Sendable, Hashable {
        public let groupId: String
        public let optionId: String

        private enum CodingKeys: String, CodingKey {
            case groupId = "group_id"
            case optionId = "option_id"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case option
        case inStock = "in_stock"
        case stockQuantity = "stock_quantity"
        case seenQuantity = "seen_quantity"
    }
}
