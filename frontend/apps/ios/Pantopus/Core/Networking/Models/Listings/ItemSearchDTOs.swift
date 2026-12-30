//
//  ItemSearchDTOs.swift
//  Pantopus
//
//  Saved searches for items (`backend/services/marketplace/savedSearchService.js`): words and filters, looked for within a
//  distance of the point they were saved around.
//

import Foundation

/// What a saved search is narrowed by; only what is set.
public struct ItemSearchFilters: Codable, Sendable, Hashable {
    public var category: String?
    /// `goods | gigs | rentals | vehicles`.
    public var layer: String?
    public var isFree: Bool?
    public var isWanted: Bool?
    public var minPrice: Double?
    public var maxPrice: Double?
    /// How far it looks. Only on a row of Saved, which opens the search.
    public var radiusMiles: Double?
    /// "Watch for this": what shops sell too, for 30 days.
    public var shops: Bool?

    public init() {}

    enum CodingKeys: String, CodingKey {
        case category, layer, shops
        case isFree = "is_free"
        case isWanted = "is_wanted"
        case minPrice = "min_price"
        case maxPrice = "max_price"
        case radiusMiles = "radius_miles"
    }
}

public struct SavedItemSearchDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let query: String?
    public let filters: ItemSearchFilters?
    public let notify: Bool?
    public let latitude: Double?
    public let longitude: Double?
    public let radiusMiles: Double?
    public let createdAt: String?
    /// When a shop watch ends; its owner may have chosen more than 30 days.
    public var endsAt: String?

    enum CodingKeys: String, CodingKey {
        case id, query, filters, latitude, longitude
        case createdAt = "created_at"
        case endsAt = "ends_at"
        case notify = "notify_new_matches"
        case radiusMiles = "radius_miles"
    }
}

/// `GET /api/marketplace/saved-searches`.
public struct SavedItemSearchesResponse: Decodable, Sendable, Hashable {
    public let searches: [SavedItemSearchDTO]
}

/// `POST /api/marketplace/saved-searches`.
public struct SaveItemSearchBody: Encodable, Sendable {
    let query: String
    let filters: ItemSearchFilters
    /// Only a shop watch may leave its point out: it is around the person's home then.
    let latitude: Double?
    let longitude: Double?
    let radiusMiles: Double
    let notify: Bool

    enum CodingKeys: String, CodingKey {
        case query, filters, latitude, longitude, notify
        case radiusMiles = "radius_miles"
    }
}

/// `updated`: the same words and filters were saved before, and that search has this distance and these alerts now.
public struct SaveItemSearchResponse: Decodable, Sendable, Hashable {
    public let search: SavedItemSearchDTO
    public let updated: Bool?
}
