//
//  BusinessSuggestDTOs.swift
//  Pantopus
//
//  Instant typeahead DTOs for `GET /api/businesses/suggest` (`backend/routes/businessDiscovery.js`).
//

import Foundation

public struct BusinessSuggestResponse: Decodable, Sendable, Hashable {
    public let query: String
    public let suggestions: [BusinessSuggestion]

    private enum CodingKeys: String, CodingKey {
        case query, suggestions
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        query = c.lenient(String.self, forKey: .query) ?? ""
        suggestions = c.lossyList(BusinessSuggestion.self, forKey: .suggestions)
    }
}

public struct BusinessSuggestion: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: String
    public let title: String
    public let subtitle: String?
    public let category: String?
    public let group: String?
    public let queryText: String?
    public let lat: Double?
    public let lng: Double?
    public let distanceM: Double?
    public let servesArea: Bool
    public let openNow: Bool?
    public let onPantopus: Bool
    public let verified: Bool
    public let businessUserId: String?
    public let username: String?
    public let listingId: String?
    public let placeId: String?

    private enum CodingKeys: String, CodingKey {
        case id, kind, title, subtitle, category, group, lat, lng, verified, username
        case queryText = "query_text"
        case distanceM = "distance_m"
        case servesArea = "serves_area"
        case openNow = "open_now"
        case onPantopus = "on_pantopus"
        case businessUserId = "business_user_id"
        case listingId = "listing_id"
        case placeId = "place_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(String.self, forKey: .kind)
        title = try c.decode(String.self, forKey: .title)
        subtitle = c.lenient(String.self, forKey: .subtitle)
        category = c.lenient(String.self, forKey: .category)
        group = c.lenient(String.self, forKey: .group)
        queryText = c.lenient(String.self, forKey: .queryText)
        lat = c.lenient(Double.self, forKey: .lat)
        lng = c.lenient(Double.self, forKey: .lng)
        distanceM = c.lenient(Double.self, forKey: .distanceM)
        servesArea = c.lenient(Bool.self, forKey: .servesArea) ?? false
        openNow = c.lenient(Bool.self, forKey: .openNow)
        onPantopus = c.lenient(Bool.self, forKey: .onPantopus) ?? false
        verified = c.lenient(Bool.self, forKey: .verified) ?? false
        businessUserId = c.lenient(String.self, forKey: .businessUserId)
        username = c.lenient(String.self, forKey: .username)
        listingId = c.lenient(String.self, forKey: .listingId)
        placeId = c.lenient(String.self, forKey: .placeId)
    }
}
