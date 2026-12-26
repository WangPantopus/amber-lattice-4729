//
//  DispatchDTOs+Goods.swift
//  Pantopus
//
//  Sub-Wave 2C (addendum `ta-goods` 2C.2–2C.10): "Snap & Forget" selling, free and lent items, rentals with a
//  deposit, offers, chained pickup and Demand Watch. Every field is read as optional; paid modes are absent while
//  `paid_goods` is off for the person. Nobody else's name, address, floor, comps, offers or any count is ever in what
//  a prospect reads.
//

import Foundation

// MARK: - The item

/// A comparable price range near the home (never a national number).
public struct GoodsCompsDTO: Decodable, Sendable, Hashable {
    public let lowCents: Int?
    public let medianCents: Int?
    public let highCents: Int?
    public let comparableCount: Int?

    private enum CodingKeys: String, CodingKey {
        case lowCents = "low_cents"
        case medianCents = "median_cents"
        case highCents = "high_cents"
        case comparableCount = "comparable_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lowCents = c.lenient(Int.self, forKey: .lowCents)
        medianCents = c.lenient(Int.self, forKey: .medianCents)
        highCents = c.lenient(Int.self, forKey: .highCents)
        comparableCount = c.lenient(Int.self, forKey: .comparableCount)
    }

    /// "Similar ones near you sold for $60.00–$120.00."
    var sentence: String? {
        guard let low = lowCents, let high = highCents else { return nil }
        return "Similar ones near you go for \(BusinessMoneyFormat.money(low))\u{2013}\(BusinessMoneyFormat.money(high))."
    }
}

/// One fact about an item ("Tire type · air-filled").
public struct GoodsFactDTO: Decodable, Sendable, Hashable {
    public let label: String
    public let value: String

    private enum CodingKeys: String, CodingKey {
        case label, value
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = c.lenient(String.self, forKey: .label) ?? ""
        if let text = c.lenient(String.self, forKey: .value) {
            value = text
        } else if let number = c.lenient(Double.self, forKey: .value) {
            value = number.rounded() == number ? String(Int(number)) : String(number)
        } else {
            value = ""
        }
    }
}

/// What the item is (`item_specs`): what the AI may answer from.
public struct GoodsItemSpecsDTO: Decodable, Sendable, Hashable {
    public let title: String?
    public let category: String?
    public let condition: String?
    public let description: String?
    public let brand: String?
    public let model: String?
    public let facts: [GoodsFactDTO]
    public let photos: [DispatchPhotoDTO]
    public let comps: GoodsCompsDTO?

    private enum CodingKeys: String, CodingKey {
        case title, category, condition, description, brand, model, facts, photos, comps
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = c.lenient(String.self, forKey: .title)
        category = c.lenient(String.self, forKey: .category)
        condition = c.lenient(String.self, forKey: .condition)
        description = c.lenient(String.self, forKey: .description)
        brand = c.lenient(String.self, forKey: .brand)
        model = c.lenient(String.self, forKey: .model)
        facts = c.lossyList(GoodsFactDTO.self, forKey: .facts).filter { !$0.label.isEmpty && !$0.value.isEmpty }
        photos = c.lossyList(DispatchPhotoDTO.self, forKey: .photos)
        comps = c.lenient(GoodsCompsDTO.self, forKey: .comps)
    }
}

/// One weekly pickup window, in the home's time zone (1 = Monday … 7 = Sunday).
public struct GoodsPickupWindowDTO: Codable, Sendable, Hashable {
    public var weekday: Int
    public var startLocal: String
    public var endLocal: String

    public init(weekday: Int, startLocal: String, endLocal: String) {
        self.weekday = weekday
        self.startLocal = startLocal
        self.endLocal = endLocal
    }

    private enum CodingKeys: String, CodingKey {
        case weekday
        case startLocal = "start_local"
        case endLocal = "end_local"
    }
}

/// The owner's terms (`terms`).
public struct GoodsTermsDTO: Decodable, Sendable, Hashable {
    public let askCents: Int?
    public let rentDayCents: Int?
    public let depositCents: Int?
    public let maxDays: Int?
    public let allowRunner: Bool
    public let accessKind: String?
    public let pickupWindows: [GoodsPickupWindowDTO]

    private enum CodingKeys: String, CodingKey {
        case askCents = "ask_cents"
        case rentDayCents = "rent_day_cents"
        case depositCents = "deposit_cents"
        case maxDays = "max_days"
        case allowRunner = "allow_runner"
        case accessKind = "access_kind"
        case pickupWindows = "pickup_windows"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        askCents = c.lenient(Int.self, forKey: .askCents)
        rentDayCents = c.lenient(Int.self, forKey: .rentDayCents)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        maxDays = c.lenient(Int.self, forKey: .maxDays)
        allowRunner = c.lenient(Bool.self, forKey: .allowRunner) ?? false
        accessKind = c.lenient(String.self, forKey: .accessKind)
        pickupWindows = c.lossyList(GoodsPickupWindowDTO.self, forKey: .pickupWindows)
    }
}

/// A want ("Looking for a jogging stroller under $120").
public struct GoodsWantDTO: Decodable, Sendable, Hashable {
    public let query: String?
    public let maxPriceCents: Int?
    /// `item_sale`, `item_free`, `item_lend`, `item_rent`: what will do.
    public let modes: [String]

    /// Something to keep: only that can be looked for by a deal.
    public var isToKeep: Bool {
        modes.contains("item_sale") || modes.contains("item_free")
    }

    private enum CodingKeys: String, CodingKey {
        case query, modes
        case maxPriceCents = "max_price_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        query = c.lenient(String.self, forKey: .query)
        maxPriceCents = c.lenient(Int.self, forKey: .maxPriceCents)
        modes = c.lenient([String].self, forKey: .modes) ?? []
    }
}

/// The item `ScopePacket`'s own keys, read from `scope`.
public struct GoodsScopeDTO: Decodable, Sendable, Hashable {
    /// `offer` (an item) or `want`.
    public let side: String?
    public let itemSpecs: GoodsItemSpecsDTO?
    public let terms: GoodsTermsDTO?
    public let itemWant: GoodsWantDTO?

    private enum CodingKeys: String, CodingKey {
        case side, terms
        case itemSpecs = "item_specs"
        case itemWant = "item_want"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        side = c.lenient(String.self, forKey: .side)
        itemSpecs = c.lenient(GoodsItemSpecsDTO.self, forKey: .itemSpecs)
        terms = c.lenient(GoodsTermsDTO.self, forKey: .terms)
        itemWant = c.lenient(GoodsWantDTO.self, forKey: .itemWant)
    }
}

// MARK: - Offers, money, pickup

/// An offer on an item (`OfferDTO`), to its own offerer or to the owner.
public struct GoodsOfferDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Can: Decodable, Sendable, Hashable {
        public let withdraw: Bool
        public let pay: Bool
        public let approve: Bool
        public let decline: Bool
        public let offerAgainAt: String?

        private enum CodingKeys: String, CodingKey {
            case withdraw, pay, approve, decline
            case offerAgainAt = "offer_again_at"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            withdraw = c.lenient(Bool.self, forKey: .withdraw) ?? false
            pay = c.lenient(Bool.self, forKey: .pay) ?? false
            approve = c.lenient(Bool.self, forKey: .approve) ?? false
            decline = c.lenient(Bool.self, forKey: .decline) ?? false
            offerAgainAt = c.lenient(String.self, forKey: .offerAgainAt)
        }
    }

    public let id: String
    /// `waiting`, `approved_pay_now`, `yours`, `not_accepted`, `withdrawn`, `expired`.
    public let state: String
    public let amountCents: Int?
    public let depositCents: Int?
    public let window: DispatchWindowDTO?
    public let termsDigest: String?
    public let payBy: String?
    /// Only when not accepted: "The seller isn't taking offers at that price."
    public let message: String?
    public let can: Can?
    /// To the owner: "about 1 mile", a verified resident, the name only once scheduled.
    public let fromDistance: String?
    public let fromName: String?

    private enum CodingKeys: String, CodingKey {
        case id, state, window, message, can, from
        case amountCents = "amount_cents"
        case depositCents = "deposit_cents"
        case termsDigest = "terms_digest"
        case payBy = "pay_by"
    }

    private enum FromKeys: String, CodingKey {
        case name
        case distanceLabel = "distance_label"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let state = c.lenient(String.self, forKey: .state) ?? ""
        let id = c.lenient(String.self, forKey: .id) ?? ""
        // An offer under the floor is turned away with no id: nothing was written.
        guard !id.isEmpty || state == "not_accepted" else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "An offer without an id")
        }
        self.id = id
        self.state = state
        amountCents = c.lenient(Int.self, forKey: .amountCents)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        window = c.lenient(DispatchWindowDTO.self, forKey: .window)
        termsDigest = c.lenient(String.self, forKey: .termsDigest)
        payBy = c.lenient(String.self, forKey: .payBy)
        message = c.lenient(String.self, forKey: .message)
        can = c.lenient(Can.self, forKey: .can)
        let from = try? c.nestedContainer(keyedBy: FromKeys.self, forKey: .from)
        fromDistance = from?.lenient(String.self, forKey: .distanceLabel)
        fromName = from?.lenient(String.self, forKey: .name)
    }

    var amountText: String? {
        amountCents.map(BusinessMoneyFormat.money)
    }
}

/// When and how the item changes hands.
public struct GoodsPickupDTO: Decodable, Sendable, Hashable {
    public let window: DispatchWindowDTO?
    public let unlocksAt: String?
    public let handoffRecorded: Bool
    public let proposedWindow: DispatchWindowDTO?

    private enum CodingKeys: String, CodingKey {
        case window
        case unlocksAt = "unlocks_at"
        case handoffRecorded = "handoff_recorded"
        case proposedWindow = "proposed_window"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        window = c.lenient(DispatchWindowDTO.self, forKey: .window)
        unlocksAt = c.lenient(String.self, forKey: .unlocksAt)
        handoffRecorded = c.lenient(Bool.self, forKey: .handoffRecorded) ?? false
        proposedWindow = c.lenient(DispatchWindowDTO.self, forKey: .proposedWindow)
    }
}

/// The money of an item, to its two people only.
public struct GoodsMoneyDTO: Decodable, Sendable, Hashable {
    public let priceCents: Int?
    public let depositCents: Int?
    public let payeeGetsCents: Int?
    public let priceState: String?
    public let depositState: String?
    public let payBy: String?

    private enum CodingKeys: String, CodingKey {
        case priceCents = "price_cents"
        case depositCents = "deposit_cents"
        case payeeGetsCents = "payee_gets_cents"
        case priceState = "price_state"
        case depositState = "deposit_state"
        case payBy = "pay_by"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        payeeGetsCents = c.lenient(Int.self, forKey: .payeeGetsCents)
        priceState = c.lenient(String.self, forKey: .priceState)
        depositState = c.lenient(String.self, forKey: .depositState)
        payBy = c.lenient(String.self, forKey: .payBy)
    }
}

/// A rental's own state.
public struct GoodsRentalDTO: Decodable, Sendable, Hashable {
    public let state: String?
    public let days: Int?
    public let returnDueAt: String?
    public let beforePhotos: Bool
    public let afterPhotos: Bool
    public let depositState: String?
    public let keptCents: Int?
    /// As built (2C.14): the amount, whether a part may be kept, a proposal to answer.
    public let deposit: GoodsDepositDTO?

    private enum CodingKeys: String, CodingKey {
        case state, days, deposit
        case returnDueAt = "return_due_at"
        case beforePhotos = "before_photos"
        case afterPhotos = "after_photos"
    }

    private enum DepositKeys: String, CodingKey {
        case state
        case keptCents = "kept_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state)
        days = c.lenient(Int.self, forKey: .days)
        returnDueAt = c.lenient(String.self, forKey: .returnDueAt)
        beforePhotos = c.lenient(Bool.self, forKey: .beforePhotos) ?? false
        afterPhotos = c.lenient(Bool.self, forKey: .afterPhotos) ?? false
        let deposit = try? c.nestedContainer(keyedBy: DepositKeys.self, forKey: .deposit)
        depositState = deposit?.lenient(String.self, forKey: .state)
        keptCents = deposit?.lenient(Int.self, forKey: .keptCents)
        self.deposit = c.lenient(GoodsDepositDTO.self, forKey: .deposit)
    }
}

/// A Demand Watch on a want.
public struct GoodsWatchDTO: Decodable, Sendable, Hashable {
    /// `off`, `watching`, `found`, `ended`.
    public let state: String?
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case state
        case expiresAt = "expires_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
    }
}

/// What may be done to an item now (the item keys of `actions`).
public struct GoodsActionsDTO: Decodable, Sendable, Hashable {
    public let publish, offer, withdraw, approveOffer, pay: Bool
    public let handedOff, pickedUp, returned, confirmReturn, refund, pickupRun, watch: Bool
    /// Ending a problem, and a rental's deposit (2C.14).
    public let resolveSorted, resolveGiveBack, proposeDeposit, answerDeposit: Bool

    private enum CodingKeys: String, CodingKey {
        case publish, offer, withdraw, pay, returned, refund, watch
        case approveOffer = "approve_offer"
        case handedOff = "handed_off"
        case pickedUp = "picked_up"
        case confirmReturn = "confirm_return"
        case pickupRun = "pickup_run"
        case resolveSorted = "resolve_sorted"
        case resolveGiveBack = "resolve_give_back"
        case proposeDeposit = "propose_deposit"
        case answerDeposit = "answer_deposit"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func flag(_ key: CodingKeys) -> Bool {
            c.lenient(Bool.self, forKey: key) ?? false
        }
        publish = flag(.publish)
        offer = flag(.offer)
        withdraw = flag(.withdraw)
        approveOffer = flag(.approveOffer)
        pay = flag(.pay)
        handedOff = flag(.handedOff)
        pickedUp = flag(.pickedUp)
        returned = flag(.returned)
        confirmReturn = flag(.confirmReturn)
        refund = flag(.refund)
        pickupRun = flag(.pickupRun)
        watch = flag(.watch)
        resolveSorted = flag(.resolveSorted)
        resolveGiveBack = flag(.resolveGiveBack)
        proposeDeposit = flag(.proposeDeposit)
        answerDeposit = flag(.answerDeposit)
    }
}
