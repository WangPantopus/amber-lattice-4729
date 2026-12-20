//
//  DispatchDTOs+GoodsAnswers.swift
//  Pantopus
//
//  Sub-Wave 2C on a dispatch and in the goods routes' answers (addendum `ta-goods` 2C.7–2C.10): the item keys of a
//  `DispatchDTO`, a matched item's card (never the owner), the watch offer, the photo draft and the card holds.
//

import Foundation

/// The item keys of a `DispatchDTO`, read from the same object.
public struct DispatchGoodsExtras: Decodable, Sendable, Hashable {
    public let item: GoodsScopeDTO?
    /// The owner only.
    public let floorCents: Int?
    /// The owner: offers waiting or accepted.
    public let offers: [GoodsOfferDTO]
    /// A prospect or the accepted person: their own offer.
    public let myOffer: GoodsOfferDTO?
    public let slots: [DispatchWindowDTO]
    public let pickup: GoodsPickupDTO?
    public let money: GoodsMoneyDTO?
    public let rental: GoodsRentalDTO?
    public let watch: GoodsWatchDTO?
    /// The other person's name, once scheduled.
    public let otherPartyName: String?
    public let distanceLabel: String?
    public let actions: GoodsActionsDTO?

    private enum CodingKeys: String, CodingKey {
        case scope, offers, slots, pickup, money, rental, watch, actions
        case floorCents = "floor_cents"
        case myOffer = "my_offer"
        case otherParty = "other_party"
        case distanceLabel = "distance_label"
    }

    private enum PartyKeys: String, CodingKey {
        case name
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let scope = c.lenient(GoodsScopeDTO.self, forKey: .scope)
        item = scope?.side == nil && scope?.itemSpecs == nil && scope?.itemWant == nil ? nil : scope
        floorCents = c.lenient(Int.self, forKey: .floorCents)
        offers = c.lossyList(GoodsOfferDTO.self, forKey: .offers)
        myOffer = c.lenient(GoodsOfferDTO.self, forKey: .myOffer)
        slots = c.lossyList(DispatchWindowDTO.self, forKey: .slots)
        pickup = c.lenient(GoodsPickupDTO.self, forKey: .pickup)
        money = c.lenient(GoodsMoneyDTO.self, forKey: .money)
        rental = c.lenient(GoodsRentalDTO.self, forKey: .rental)
        watch = c.lenient(GoodsWatchDTO.self, forKey: .watch)
        otherPartyName = (try? c.nestedContainer(keyedBy: PartyKeys.self, forKey: .otherParty))?.lenient(String.self, forKey: .name)
        distanceLabel = c.lenient(String.self, forKey: .distanceLabel)
        actions = c.lenient(GoodsActionsDTO.self, forKey: .actions)
    }

    var isEmpty: Bool {
        item == nil && floorCents == nil && offers.isEmpty && myOffer == nil && pickup == nil && money == nil && watch == nil
    }
}

/// A matched item (`ItemCardDTO`): no owner name, id or avatar; no home; no point.
public struct GoodsItemCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public let dispatchId: String
    public let routeMode: String?
    public let title: String?
    public let condition: String?
    public let photoUrls: [String]
    public let priceCents: Int?
    public let rentDayCents: Int?
    public let depositCents: Int?
    public let areaLabel: String?
    public let distanceLabel: String?

    public var id: String {
        dispatchId
    }

    private enum CodingKeys: String, CodingKey {
        case title, condition
        case dispatchId = "dispatch_id"
        case routeMode = "route_mode"
        case photoUrls = "photo_urls"
        case priceCents = "price_cents"
        case rentDayCents = "rent_day_cents"
        case depositCents = "deposit_cents"
        case areaLabel = "area_label"
        case distanceLabel = "distance_label"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .dispatchId), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .dispatchId, in: c, debugDescription: "A card without an item")
        }
        dispatchId = id
        routeMode = c.lenient(String.self, forKey: .routeMode)
        title = c.lenient(String.self, forKey: .title)
        condition = c.lenient(String.self, forKey: .condition)
        photoUrls = c.lenient([String].self, forKey: .photoUrls) ?? []
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        rentDayCents = c.lenient(Int.self, forKey: .rentDayCents)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        areaLabel = c.lenient(String.self, forKey: .areaLabel)
        distanceLabel = c.lenient(String.self, forKey: .distanceLabel)
    }

    /// "$95.00", "$15.00 a day", "Free", "To borrow".
    var priceText: String {
        switch routeMode {
        case "item_free": "Free"
        case "item_borrow": "To borrow"
        case "item_rent": rentDayCents.map { "\(BusinessMoneyFormat.money($0)) a day" } ?? "To rent"
        default: priceCents.map(BusinessMoneyFormat.money) ?? ""
        }
    }
}

/// D2-INV-4: with nothing to show, one calm sentence and its button.
public struct GoodsWatchOfferDTO: Decodable, Sendable, Hashable {
    public let canWatch: Bool
    public let sentence: String?

    private enum CodingKeys: String, CodingKey {
        case sentence
        case canWatch = "can_watch"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        canWatch = c.lenient(Bool.self, forKey: .canWatch) ?? false
        sentence = c.lenient(String.self, forKey: .sentence)
    }
}

/// The 2C keys of a draft answer (an item ask): what to do next, matches, or the watch offer.
public struct DispatchDraftGoodsExtras: Decodable, Sendable, Hashable {
    /// `create_item`, `matches`, `watch`.
    public let goodsNext: String?
    public let matches: [GoodsItemCardDTO]
    public let watchOffer: GoodsWatchOfferDTO?

    private enum CodingKeys: String, CodingKey {
        case matches
        case goodsNext = "goods_next"
        case watchOffer = "watch_offer"
    }

    /// Anything to show (the keys decode from any answer, so an absent block reads as empty).
    public var hasContent: Bool {
        goodsNext != nil || !matches.isEmpty || watchOffer != nil
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        goodsNext = c.lenient(String.self, forKey: .goodsNext)
        matches = c.lossyList(GoodsItemCardDTO.self, forKey: .matches)
        watchOffer = c.lenient(GoodsWatchOfferDTO.self, forKey: .watchOffer)
    }
}

/// `POST /goods/wants`: what someone is looking for, in their own words.
public struct GoodsWantBody: Encodable, Sendable, Hashable {
    public let prompt: String
    public let homeId: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case prompt
        case homeId = "home_id"
        case clientRequestId = "client_request_id"
    }
}

/// `POST /goods/wants` → the want, matches near them (never the owner), or the watch offer.
public struct GoodsWantAnswer: Decodable, Sendable {
    public let dispatch: DispatchDTO?
    public let goods: DispatchDraftGoodsExtras

    private enum CodingKeys: String, CodingKey {
        case dispatch
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
        goods = try DispatchDraftGoodsExtras(from: decoder)
    }
}

/// `GET /goods/matches?want_id=`.
public struct GoodsMatchesAnswer: Decodable, Sendable {
    public let matches: [GoodsItemCardDTO]
    public let watchOffer: GoodsWatchOfferDTO?

    private enum CodingKeys: String, CodingKey {
        case matches
        case watchOffer = "watch_offer"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        matches = c.lossyList(GoodsItemCardDTO.self, forKey: .matches)
        watchOffer = c.lenient(GoodsWatchOfferDTO.self, forKey: .watchOffer)
    }
}

/// `POST /goods/items/draft-from-photos`: a suggestion only, nothing saved.
public struct GoodsPhotoDraftAnswer: Decodable, Sendable {
    public let suggested: GoodsItemSpecsDTO?
    public let comps: GoodsCompsDTO?
    /// `ok` or `off` (the model was off or late: the person writes it).
    public let ai: String?

    private enum CodingKeys: String, CodingKey {
        case suggested, comps, ai
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        suggested = c.lenient(GoodsItemSpecsDTO.self, forKey: .suggested)
        comps = c.lenient(GoodsCompsDTO.self, forKey: .comps)
        ai = c.lenient(String.self, forKey: .ai)
    }
}

/// `POST /goods/:id/pay`: one card hold per role (price, rent fee, deposit).
public struct GoodsPayAnswer: Decodable, Sendable {
    public struct Hold: Decodable, Sendable, Hashable {
        public let role: String?
        public let clientSecret: String
        public let amountCents: Int?

        private enum CodingKeys: String, CodingKey {
            case role
            case clientSecret = "client_secret"
            case amountCents = "amount_cents"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard let secret = c.lenient(String.self, forKey: .clientSecret), !secret.isEmpty else {
                throw DecodingError.dataCorruptedError(forKey: .clientSecret, in: c, debugDescription: "No client secret")
            }
            clientSecret = secret
            role = c.lenient(String.self, forKey: .role)
            amountCents = c.lenient(Int.self, forKey: .amountCents)
        }
    }

    public let payments: [Hold]
    public let payBy: String?

    private enum CodingKeys: String, CodingKey {
        case payments
        case payBy = "pay_by"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        payments = c.lossyList(Hold.self, forKey: .payments)
        payBy = c.lenient(String.self, forKey: .payBy)
    }
}

/// `GET /goods/options`: the modes, categories and conditions this person may use.
public struct GoodsOptionsDTO: Decodable, Sendable {
    public let modes: [String]
    public let categories: [HelperCategoryDTO]
    public let conditions: [HelperCategoryDTO]
    public let paidGoods: Bool

    private enum CodingKeys: String, CodingKey {
        case modes, categories, conditions
        case paidGoods = "paid_goods"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        modes = c.lenient([String].self, forKey: .modes) ?? []
        categories = Self.options(c, .categories)
        conditions = Self.options(c, .conditions)
        paidGoods = c.lenient(Bool.self, forKey: .paidGoods) ?? false
    }

    /// `[{ key, label }]`, or plain keys.
    private static func options(_ c: KeyedDecodingContainer<CodingKeys>, _ key: CodingKeys) -> [HelperCategoryDTO] {
        let rich = c.lossyList(HelperCategoryDTO.self, forKey: key)
        if !rich.isEmpty { return rich }
        let plain = c.lenient([String].self, forKey: key) ?? []
        return plain.compactMap { try? JSONDecoder().decode(HelperCategoryDTO.self, from: Data(#"{"key":"\#($0)"}"#.utf8)) }
    }
}
