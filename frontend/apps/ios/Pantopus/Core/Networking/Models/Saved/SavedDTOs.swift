//
//  SavedDTOs.swift
//  Pantopus
//
//  Saved: everything a person saved, in one list (`backend/routes/saved.js`).
//

import Foundation

/// One category with something in it: "Posts", 3.
public struct SavedCategoryDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    public let count: Int

    public var id: String {
        key
    }
}

/// One saved thing, whatever it is. One that is gone, or that this person can't open any more, is not `available`: its
/// title says so and nothing else of it is sent.
public struct SavedItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    /// `post | plan | task | item | product | business | offer | place | steps | card | task_search | item_search`; one this app
    /// doesn't know still lists, and opens nothing.
    public let kind: String
    public let itemId: String
    public let category: String
    public var savedAt: String
    /// What it is, in a word: "Task", "Field card".
    public let label: String
    public let available: Bool
    /// Sold, cancelled, ended or used.
    public let over: Bool
    /// A business the person follows: taking it off stops that.
    public let following: Bool?
    public let title: String
    public let subtitle: String?
    /// "Sold", "Cancelled", "Ended".
    public let status: String?
    public let imageUrl: String?
    /// False for a household's coupon, which nobody takes off for the others.
    public let removable: Bool
    /// A coupon's delivery, for its page; or the business that an offer without one, or a product or service, opens.
    public let deliveryId: String?
    public let businessId: String?
    /// A saved search's words, and for one for items its filters and distance.
    public let query: String?
    public let filters: ItemSearchFilters?
    /// A saved place's point.
    public let latitude: Double?
    public let longitude: Double?

    public var id: String {
        key
    }

    enum CodingKeys: String, CodingKey {
        case key, kind, category, label, available, over, following, title, subtitle, status, removable, query, filters, latitude, longitude
        case itemId = "id"
        case savedAt = "saved_at"
        case imageUrl = "image_url"
        case deliveryId = "delivery_id"
        case businessId = "business_id"
    }
}

/// `GET /api/saved`: a page, newest save first.
public struct SavedPageDTO: Decodable, Sendable, Hashable {
    public let items: [SavedItemDTO]
    public let nextCursor: String?
    /// Everything saved, whichever category was asked for.
    public let total: Int
    public let categories: [SavedCategoryDTO]

    enum CodingKeys: String, CodingKey {
        case items, total, categories
        case nextCursor = "next_cursor"
    }
}

/// `DELETE /api/saved/:kind/:id`. `undo` puts it back where it was, for ten minutes.
public struct SavedRemovedDTO: Decodable, Sendable, Hashable {
    public let removed: Bool
    public let undo: String?
}

/// `POST /api/saved/undo`.
public struct SavedRestoredDTO: Decodable, Sendable, Hashable {
    public let restored: Bool
}

struct SavedUndoBody: Encodable {
    let undo: String
}

/// `GET /api/saved/products`: which of one business's products and services the person saved.
public struct SavedProductIdsDTO: Decodable, Sendable, Hashable {
    public let ids: [String]
}

/// `PUT /api/saved/plan/:id`, and `PUT /api/saved/product/:id`.
public struct SavedPlanDTO: Decodable, Sendable, Hashable {
    public let saved: Bool
}
