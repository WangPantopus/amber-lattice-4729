//
//  ShopWatchDTOs.swift
//  Pantopus
//
//  A person's shop watches (`backend/services/marketplace/watchDesk.js`): for words ("Watch for this"), or for one exact item of a
//  shop. Only ever their own.
//

import Foundation

/// What a watch on one exact item waits for.
public enum ShopWatchWish: String, Codable, Sendable, Hashable {
    /// It is back in stock.
    case stock
    /// One comes to a price or less, tax included.
    case price
    /// A pickup time opens on a day.
    case pickup
}

public struct ShopWatchDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// `words | item`.
    public let kind: String
    public let title: String
    /// `running | paused | told | ended`. Told: it told what it was for, and is over.
    public let state: String
    /// It runs, but its owner has paused everything ("Taken care of").
    public let resting: Bool?
    public let endsAt: String
    /// The last check that worked, and whether that is too long ago.
    public let checkedAt: String?
    public let checkLate: Bool?
    /// Its item's page. For words there is none here.
    public let link: String?
    public let radiusMiles: Double?
    public let wish: String?
    public let wishText: String?
    /// "2027-01-02", a day at the shop.
    public let pickupDay: String?
    public let itemId: String?
    public let optionsText: String?
    /// Which of the shop's places, where it has several.
    public let locationName: String?
    public let businessId: String?
    public let businessName: String?
    public let toldAt: String?
    /// It was so already when it went on after a pause: the next time is told of.
    public let soAlready: Bool?

    enum CodingKeys: String, CodingKey {
        case id, kind, title, state, resting, link, wish
        case endsAt = "ends_at"
        case checkedAt = "checked_at"
        case checkLate = "check_late"
        case radiusMiles = "radius_miles"
        case wishText = "wish_text"
        case pickupDay = "pickup_day"
        case itemId = "item_id"
        case optionsText = "options_text"
        case locationName = "location_name"
        case businessId = "business_id"
        case businessName = "business_name"
        case toldAt = "told_at"
        case soAlready = "so_already"
    }
}

/// `GET /api/marketplace/watches`: newest first, and how many of the ten places are taken.
public struct ShopWatchListDTO: Decodable, Sendable, Hashable {
    public let watches: [ShopWatchDTO]
    public let places: Int
    public let placesTaken: Int

    enum CodingKeys: String, CodingKey {
        case watches, places
        case placesTaken = "places_taken"
    }
}

/// `updated`: they had this watch already, and it was changed.
public struct ShopWatchAnswerDTO: Decodable, Sendable, Hashable {
    public let watch: ShopWatchDTO
    public let updated: Bool?
}

/// `POST /api/marketplace/watches`.
public struct StartShopWatchBody: Encodable, Sendable {
    let itemId: String
    let optionIds: [String]
    let locationId: String?
    let wish: ShopWatchWish
    var maxTotalCents: Int?
    var pickupDay: String?
    var days: Int?

    enum CodingKeys: String, CodingKey {
        case wish, days
        case itemId = "item_id"
        case optionIds = "option_ids"
        case locationId = "location_id"
        case maxTotalCents = "max_total_cents"
        case pickupDay = "pickup_day"
    }
}

/// `PATCH /api/marketplace/watches/:id`: one of the two.
public struct ChangeShopWatchBody: Encodable, Sendable {
    var paused: Bool?
    var days: Int?
}
