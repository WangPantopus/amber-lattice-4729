//
//  BusinessItemSearchDTOs.swift
//  Pantopus
//
//  Finding what a person wants to buy or book nearby (Wave D, wire contract §6.2): the items themselves, and the few
//  that made a business match a search (`matched_items`).
//

import Foundation

/// An item that matched a search, on its business's row or pin.
public struct MatchedCatalogItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let priceText: String?
    public let isOrderable: Bool
    public let inStock: Bool
    public let bookable: Bool
    /// What it is (`menu_item`, `product`, `service`, …).
    public let kind: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, bookable, kind
        case priceText = "price_text"
        case isOrderable = "is_orderable"
        case inStock = "in_stock"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        priceText = c.lenient(String.self, forKey: .priceText)
        isOrderable = c.lenient(Bool.self, forKey: .isOrderable) ?? false
        inStock = c.lenient(Bool.self, forKey: .inStock) ?? true
        bookable = c.lenient(Bool.self, forKey: .bookable) ?? false
        kind = c.lenient(String.self, forKey: .kind)
    }
}

/// `GET /api/businesses/items/search`.
public struct BusinessItemSearchResponse: Decodable, Sendable, Hashable {
    public let items: [Item]
    public let total: Int
    public let hasMore: Bool
    /// Fewer than three of all of them can still be had.
    public let few: Bool
    /// Then, the words ask for a kind of business ("dentist"), which a list of businesses answers better.
    public let namesBusiness: Bool
    /// Asked for (`shops=1`) with few found: shops near there that may carry it. Nil while the business map is off.
    public let shops: [Shop]?
    /// They were asked for and couldn't be read, which isn't the same as none.
    public let shopsUnread: Bool

    /// A shop of the business map: where to look, never what it has or what that costs.
    public struct Shop: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let category: String?
        public let lat: Double
        public let lng: Double
        public let distanceMiles: Double
        public let openNow: Bool?
        public let website: String?
        public let phone: String?
        /// The day its listing was last renewed ("2025-08-19").
        public let listedOn: String?

        private enum CodingKeys: String, CodingKey {
            case id, name, category, lat, lng, website
            case distanceMiles = "distance_miles"
            case openNow = "open_now"
            case phone = "phone_e164"
            case listedOn = "listed_on"
        }
    }

    public struct Item: Decodable, Sendable, Hashable, Identifiable {
        public let match: MatchedCatalogItemDTO
        public let description: String?
        public let imageURL: String?
        public let canAskQuote: Bool
        /// The shop counted it by hand a while ago, and it may have run out since.
        public let stockUnsure: Bool
        /// By the rule of the shop's own page; how many they are is never told.
        public let lowStock: Bool
        /// Searched with a time or a day ("quiche by 5 pm", "bread on Saturday"): when it can be picked up, in words.
        public let readyText: String?
        /// With it, until when it can be ordered for then: "Order before 3:45 PM on Saturday".
        public let orderByText: String?
        /// Asked for "gluten free" or "vegan": that it is the shop that says so. To be shown with it.
        public let saysSoText: String?
        public let business: Business

        public var id: String {
            match.id
        }

        private enum CodingKeys: String, CodingKey {
            case description, business
            case imageURL = "image_url"
            case canAskQuote = "can_ask_quote"
            case stockUnsure = "stock_unsure"
            case lowStock = "low_stock"
            case readyText = "ready_text"
            case orderByText = "order_by_text"
            case saysSoText = "says_so_text"
        }

        public init(from decoder: any Decoder) throws {
            match = try MatchedCatalogItemDTO(from: decoder)
            let c = try decoder.container(keyedBy: CodingKeys.self)
            description = c.lenient(String.self, forKey: .description)
            imageURL = c.lenient(String.self, forKey: .imageURL)
            canAskQuote = c.lenient(Bool.self, forKey: .canAskQuote) ?? false
            stockUnsure = c.lenient(Bool.self, forKey: .stockUnsure) ?? false
            lowStock = c.lenient(Bool.self, forKey: .lowStock) ?? false
            readyText = c.lenient(String.self, forKey: .readyText)
            orderByText = c.lenient(String.self, forKey: .orderByText)
            saysSoText = c.lenient(String.self, forKey: .saysSoText)
            business = try c.decode(Business.self, forKey: .business)
        }
    }

    public struct Business: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
        public let verified: Bool
        public let averageRating: Double?
        public let reviewCount: Int
        public let distanceMiles: Double?
        public let openNow: Bool?
        /// The nearest of its places that sells the thing, which the distance and the hours are about ("East, Washougal").
        /// Nil for a business with one place.
        public let placeName: String?
        public let placeId: String?
        /// Its handle and its town, as the answer for another shop beside something sold out gives them.
        public let username: String?
        public let town: String?

        private struct Place: Decodable {
            let id: String?
            let name: String?
        }

        private enum CodingKeys: String, CodingKey {
            case id, name, verified, location
            case averageRating = "average_rating"
            case reviewCount = "review_count"
            case distanceMiles = "distance_miles"
            case openNow = "open_now"
            case username, town
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = c.lenient(String.self, forKey: .name) ?? "Business"
            verified = c.lenient(Bool.self, forKey: .verified) ?? false
            averageRating = c.lenient(Double.self, forKey: .averageRating)
            reviewCount = c.lenient(Int.self, forKey: .reviewCount) ?? 0
            distanceMiles = c.lenient(Double.self, forKey: .distanceMiles)
            openNow = c.lenient(Bool.self, forKey: .openNow)
            let place = c.lenient(Place.self, forKey: .location)
            placeName = place?.name
            placeId = place?.id
            username = c.lenient(String.self, forKey: .username)
            town = c.lenient(String.self, forKey: .town)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case items, total, few, shops
        case hasMore = "has_more"
        case shopsUnread = "shops_unread"
        case namesBusiness = "names_business"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.lossyList(Item.self, forKey: .items)
        total = c.lenient(Int.self, forKey: .total) ?? items.count
        hasMore = c.lenient(Bool.self, forKey: .hasMore) ?? false
        few = c.lenient(Bool.self, forKey: .few) ?? false
        namesBusiness = c.lenient(Bool.self, forKey: .namesBusiness) ?? false
        shops = c.contains(.shops) ? c.lossyList(Shop.self, forKey: .shops) : nil
        shopsUnread = c.lenient(Bool.self, forKey: .shopsUnread) ?? false
    }
}

/// `GET /api/businesses/:businessId/items/:itemId/elsewhere`: one thing like it at one other shop, or none.
public struct ItemElsewhereResponse: Decodable, Sendable, Hashable {
    public let item: BusinessItemSearchResponse.Item?
}

/// The items in the main search's answer (`GET /api/identity/search?include_items=1`); none from a server that doesn't
/// search them.
public struct UniversalSearchItemsResponse: Decodable, Sendable, Hashable {
    public let items: [BusinessItemSearchResponse.Item]
    public let total: Int

    private enum CodingKeys: String, CodingKey {
        case items
        case total = "items_total"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.lossyList(BusinessItemSearchResponse.Item.self, forKey: .items)
        total = c.lenient(Int.self, forKey: .total) ?? items.count
    }
}

/// `GET /api/me/coupons`: a coupon the person or their home saved.
public struct SavedCouponDTO: Decodable, Sendable, Hashable, Identifiable {
    public let redemptionId: String
    public let deliveryId: String
    /// "20% off".
    public let label: String
    public let headline: String?
    public let code: String?
    public let minPurchaseCents: Int
    /// "On $25.00 or more".
    public let minPurchaseText: String?
    /// `online`, `in_store` or `both`.
    public let place: String?

    public var id: String {
        redemptionId
    }

    private enum CodingKeys: String, CodingKey {
        case label, headline, code
        case redemptionId = "offer_redemption_id"
        case deliveryId = "delivery_id"
        case minPurchaseCents = "min_purchase_cents"
        case minPurchaseText = "min_purchase_text"
        case place = "where"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        redemptionId = try c.decode(String.self, forKey: .redemptionId)
        deliveryId = try c.decode(String.self, forKey: .deliveryId)
        label = c.lenient(String.self, forKey: .label) ?? "Coupon"
        headline = c.lenient(String.self, forKey: .headline)
        code = c.lenient(String.self, forKey: .code)
        minPurchaseCents = c.lenient(Int.self, forKey: .minPurchaseCents) ?? 0
        minPurchaseText = c.lenient(String.self, forKey: .minPurchaseText)
        place = c.lenient(String.self, forKey: .place)
    }
}

public struct SavedCouponsResponse: Decodable, Sendable, Hashable {
    public let coupons: [SavedCouponDTO]

    private enum CodingKeys: String, CodingKey {
        case coupons
    }

    public init(from decoder: any Decoder) throws {
        coupons = try decoder.container(keyedBy: CodingKeys.self).lossyList(SavedCouponDTO.self, forKey: .coupons)
    }
}
