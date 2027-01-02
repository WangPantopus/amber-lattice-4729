//
//  GigSavedSearchDTOs.swift
//  Pantopus
//
//  Decoder shapes for `/api/gigs/saved-searches` (P6a) — the caller's
//  saved filter sets plus alert state. Mirrors the `GigSavedSearch`
//  row returned by `backend/routes/gigSavedSearches.js`.
//

import Foundation

/// One saved search from `GET /api/gigs/saved-searches`. Alerts arrive
/// as ordinary notifications (`gig_saved_search_match`) — this DTO only
/// backs the manage sheet.
public struct GigSavedSearchDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let userId: String?
    /// Stored display name. `nil`/empty rows derive one client-side.
    public let name: String?
    public let category: String?
    public let search: String?
    public let minPrice: Double?
    public let maxPrice: Double?
    /// One of `asap | today | scheduled | flexible`.
    public let scheduleType: String?
    /// One of `fixed | hourly | offers`.
    public let payType: String?
    public let latitude: Double?
    public let longitude: Double?
    public let radiusMiles: Double?
    public let notify: Bool?
    public let createdAt: String?
    public let lastNotifiedAt: String?
    /// Only from a review (`/several`): what a later save has to name.
    public var version: String?

    enum CodingKeys: String, CodingKey {
        case id, name, category, search, latitude, longitude, notify, version
        case userId = "user_id"
        case minPrice = "min_price"
        case maxPrice = "max_price"
        case scheduleType = "schedule_type"
        case payType = "pay_type"
        case radiusMiles = "radius_miles"
        case createdAt = "created_at"
        case lastNotifiedAt = "last_notified_at"
    }
}

/// `GET /api/gigs/saved-searches` envelope.
public struct GigSavedSearchListResponse: Decodable, Sendable {
    public let searches: [GigSavedSearchDTO]
}

/// `POST` / `PATCH /api/gigs/saved-searches` envelope. `deduped` is
/// `true` only when a duplicate-criteria POST upserted onto an existing
/// row (re-enabling its alerts) instead of creating a new one.
public struct GigSavedSearchSaveResponse: Decodable, Sendable {
    public let search: GigSavedSearchDTO
    public let deduped: Bool?
}

/// One area, distance and notification setting for up to eight kinds of work, or any task.
struct SeveralTaskSearchesBody: Encodable {
    /// A kind as it was when it was read. The server saves nothing when it is another one by now.
    struct Previous: Encodable {
        let id: String
        let version: String
        let category: String?
        let latitude: Double
        let longitude: Double
        let radiusMiles: Double
        let notify: Bool

        enum CodingKeys: String, CodingKey {
            case id, version, category, latitude, longitude, notify
            case radiusMiles = "radius_miles"
        }

        func encode(to encoder: any Encoder) throws {
            var fields = encoder.container(keyedBy: CodingKeys.self)
            try fields.encode(id, forKey: .id)
            try fields.encode(version, forKey: .version)
            // Any task is said as null.
            try fields.encode(category, forKey: .category)
            try fields.encode(latitude, forKey: .latitude)
            try fields.encode(longitude, forKey: .longitude)
            try fields.encode(radiusMiles, forKey: .radiusMiles)
            try fields.encode(notify, forKey: .notify)
        }
    }

    /// Nil: any task.
    let categories: [String]?
    let latitude: Double
    let longitude: Double
    let radiusMiles: Double
    let notify: Bool
    /// Nil only reads.
    var previous: [Previous]?

    enum CodingKeys: String, CodingKey {
        case categories, latitude, longitude, notify, previous
        case radiusMiles = "radius_miles"
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(categories, forKey: .categories)
        try fields.encode(latitude, forKey: .latitude)
        try fields.encode(longitude, forKey: .longitude)
        try fields.encode(radiusMiles, forKey: .radiusMiles)
        try fields.encode(notify, forKey: .notify)
        try fields.encodeIfPresent(previous, forKey: .previous)
    }
}

/// Each kind in the order it was sent; null where nothing is saved yet.
struct SeveralTaskSearchesResponse: Decodable {
    let searches: [GigSavedSearchDTO?]
}
