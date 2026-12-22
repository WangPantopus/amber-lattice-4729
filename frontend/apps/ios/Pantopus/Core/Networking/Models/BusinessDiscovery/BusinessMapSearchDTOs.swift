//
//  BusinessMapSearchDTOs.swift
//  Pantopus
//
//  A search of the business map, and its list (build contract §7).
//

import Foundation

/// `GET /api/businesses/search?listings=1&south=…`: the Pantopus businesses in `results` (as today), the listings
/// after them.
public struct BusinessMapSearchResponse: Decodable, Sendable, Hashable {
    public let results: [BusinessDiscoverySearchResponse.Item]
    public let hasMoreResults: Bool
    public let listings: [BusinessMapSearchListing]
    public let listingsTotal: Int?
    public let listingsPage: Int
    public let listingsHasMore: Bool
    /// The first look at a place: some of its shops are still being read. Ask again in a moment.
    public let listingsPending: Bool
    /// True when the panned box held no matches and the server widened via FTS5 around center.
    public let expandedSearch: Bool
    /// Where the closest of a widened search's matches is; nil from an older server, or when nothing widened.
    public let expandedNear: BusinessMapNear?

    private enum CodingKeys: String, CodingKey {
        case results, pagination, listings
        case listingsTotal = "listings_total"
        case listingsPage = "listings_page"
        case listingsHasMore = "listings_has_more"
        case listingsPending = "listings_pending"
        case expandedSearch = "expanded_search"
        case expandedNear = "expanded_near"
    }

    private enum PaginationKeys: String, CodingKey {
        case hasMore = "has_more"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        results = c.lossyList(BusinessDiscoverySearchResponse.Item.self, forKey: .results)
        let pagination = try? c.nestedContainer(keyedBy: PaginationKeys.self, forKey: .pagination)
        hasMoreResults = pagination?.lenient(Bool.self, forKey: .hasMore) ?? false
        listings = c.lossyList(BusinessMapSearchListing.self, forKey: .listings)
        listingsTotal = c.lenient(Int.self, forKey: .listingsTotal)
        listingsPage = c.lenient(Int.self, forKey: .listingsPage) ?? 1
        listingsHasMore = c.lenient(Bool.self, forKey: .listingsHasMore) ?? false
        listingsPending = c.lenient(Bool.self, forKey: .listingsPending) ?? false
        expandedSearch = c.lenient(Bool.self, forKey: .expandedSearch) ?? false
        expandedNear = c.lenient(BusinessMapNear.self, forKey: .expandedNear)
    }
}

/// The closest match of a widened search: its town, and its point unless its address is private or it serves an area.
public struct BusinessMapNear: Decodable, Sendable, Hashable {
    public let city: String?
    public let state: String?
    public let lat: Double?
    public let lng: Double?

    private enum CodingKeys: String, CodingKey {
        case city, state, lat, lng
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        lat = c.lenient(Double.self, forKey: .lat)
        lng = c.lenient(Double.self, forKey: .lng)
    }
}

/// A listing in the list. A `serves_area` one has no point and no street: "Serves this area" with its city.
public struct BusinessMapSearchListing: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let group: String?
    public let category: String?
    public let city: String?
    public let lat: Double?
    public let lng: Double?
    public let servesArea: Bool
    public let openNow: Bool?
    public let distanceM: Double?

    /// Where its pin is; nil for one that serves an area, whatever else the answer says.
    var point: (lat: Double, lng: Double)? {
        guard !servesArea, let lat, let lng else { return nil }
        return (lat, lng)
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, group, category, city, lat, lng
        case servesArea = "serves_area"
        case openNow = "open_now"
        case distanceM = "distance_m"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        group = c.lenient(String.self, forKey: .group)
        category = c.lenient(String.self, forKey: .category)
        city = c.lenient(String.self, forKey: .city)
        lat = c.lenient(Double.self, forKey: .lat)
        lng = c.lenient(Double.self, forKey: .lng)
        servesArea = c.lenient(Bool.self, forKey: .servesArea) ?? false
        openNow = c.lenient(Bool.self, forKey: .openNow)
        distanceM = c.lenient(Double.self, forKey: .distanceM)
    }
}
