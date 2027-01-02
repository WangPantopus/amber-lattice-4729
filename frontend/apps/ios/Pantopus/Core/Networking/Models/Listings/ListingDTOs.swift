//
//  ListingDTOs.swift
//  Pantopus
//
//  any Decoder shapes for `/api/listings/*`. Mirrors the
//  `normalizeListingRow` projection in
//  `backend/services/marketplace/marketplaceService.js:82`.
//

import Foundation

/// One row from the marketplace endpoints.
public struct ListingDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let userId: String?
    public let title: String?
    public let description: String?
    public let price: Double?
    public let isFree: Bool?
    public let category: String?
    public let condition: String?
    public let status: String?
    public let mediaUrls: [String]?
    public let firstImage: String?
    public let layer: String?
    public let listingType: String?
    public let latitude: Double?
    public let longitude: Double?
    public let locationName: String?
    public let distanceMeters: Double?
    public let createdAt: String?
    public let userHasSaved: Bool?
    public let approxLocation: ListingApproxLocation?
    /// Lifetime impressions (from `Listing.view_count`).
    public let viewCount: Int?
    /// Live offer/message count from the buyer side (from
    /// `Listing.active_offer_count`). Drives the chip-meta line on My
    /// listings rows.
    public let activeOfferCount: Int?
    /// When the seller marked the listing sold.
    public let soldAt: String?
    /// When the seller archived the listing.
    public let archivedAt: String?
    /// The seller, as the identity serializer shapes it (`GET /api/listings/:id`); nil on list rows.
    public var creator: GigCreator?
    /// Food & Baked Goods: what its seller has to give. `bestByDate` is a calendar day (`ListingBestByDay`).
    public var ingredients: [String]?
    public var bestByDate: String?
    /// What its seller confirmed, and when it changes hands; only while `deal_items` is on.
    public var item: ListingItemBlock?
    /// How others are shown its place (`approx_area`, `neighborhood_only`, …), and whether this reader gets the point as it is: its
    /// seller, and a buyer it was shared with.
    public var locationPrecision: String?
    public var locationUnlocked: Bool?
    /// Looked for, not sold, and what they would pay at most (`ListingWanted.swift`).
    public var isWanted: Bool?
    public var budgetMax: Double?
    /// People can offer a trade for it, and what its seller would like.
    public var openToTrades: Bool?
    public var tradePreferences: String?

    /// The point that came was moved by the server, as it is for everybody else: it is somewhere near, so it is drawn as an area.
    public var isNearPoint: Bool {
        locationUnlocked != true
    }

    /// Others get a point near it. Without a word about it the server gives them one.
    public var isOnMapForOthers: Bool {
        latitude != nil && longitude != nil && !["neighborhood_only", "none"].contains(locationPrecision ?? "")
    }

    enum CodingKeys: String, CodingKey {
        case id
        case userId = "user_id"
        case title, description, price
        case isFree = "is_free"
        case category, condition, status
        case mediaUrls = "media_urls"
        case firstImage = "first_image"
        case layer
        case listingType = "listing_type"
        case latitude
        case longitude
        case locationName = "location_name"
        case distanceMeters = "distance_meters"
        case createdAt = "created_at"
        case userHasSaved
        case approxLocation = "approx_location"
        case viewCount = "view_count"
        case activeOfferCount = "active_offer_count"
        case soldAt = "sold_at"
        case archivedAt = "archived_at"
        case creator
        case ingredients
        case bestByDate = "best_by_date"
        case item
        case locationPrecision = "location_precision"
        case locationUnlocked
        case isWanted = "is_wanted"
        case budgetMax = "budget_max"
        case openToTrades = "open_to_trades"
        case tradePreferences = "trade_preferences"
    }
}

/// Envelope from `GET /api/listings/me` — the current user's own
/// listings, optionally filtered by `status`. Route:
/// `backend/routes/listings.js:1058`.
public struct MyListingsResponse: Decodable, Sendable {
    public let listings: [ListingDTO]
    public let pagination: ListingsPagination?
}

/// Privacy-safe coarse location surfaced on map / in-bounds responses.
public struct ListingApproxLocation: Decodable, Sendable, Hashable {
    public let latitude: Double?
    public let longitude: Double?
    public let label: String?
}

/// Pagination cursor returned by `/browse` and `/nearby`.
public struct ListingsPagination: Decodable, Sendable, Hashable {
    public let limit: Int?
    public let offset: Int?
    public let hasMore: Bool?
    public let nextCursor: String?

    enum CodingKeys: String, CodingKey {
        case limit, offset
        case hasMore
        case nextCursor = "next_cursor"
    }
}

/// Envelope from `/api/listings/browse`.
public struct ListingsBrowseResponse: Decodable, Sendable {
    public let listings: [ListingDTO]
    public let pagination: ListingsPagination?
    public let nearestActivityCenter: NearestActivityCenter?

    enum CodingKeys: String, CodingKey {
        case listings, pagination
        case nearestActivityCenter = "nearest_activity_center"
    }
}

/// Envelope from `/api/listings/nearby`.
public struct ListingsNearbyResponse: Decodable, Sendable {
    public let listings: [ListingDTO]
    public let pagination: ListingsPagination?
}

/// Envelope from `/api/listings/in-bounds`.
public struct ListingsInBoundsResponse: Decodable, Sendable {
    public let listings: [ListingDTO]
    public let nearestActivityCenter: NearestActivityCenter?

    enum CodingKeys: String, CodingKey {
        case listings
        case nearestActivityCenter = "nearest_activity_center"
    }
}

/// Backend hint for where to recenter the viewport when the current
/// bbox / radius is empty.
public struct NearestActivityCenter: Decodable, Sendable, Hashable {
    public let latitude: Double?
    public let longitude: Double?
}

/// Envelope from `/api/listings/categories`.
public struct ListingsCategoriesResponse: Decodable, Sendable {
    public let categories: [String]
    public let conditions: [String]
}

/// Save / unsave envelope from `POST /api/listings/:id/save`.
public struct ListingSaveResponse: Decodable, Sendable {
    public let message: String?
    public let saved: Bool?
}

/// Envelope from `GET /api/listings/:id`.
public struct ListingDetailResponse: Decodable, Sendable {
    public let listing: ListingDTO
}

/// Body for `POST /api/listings`. Mirrors the destructure at
/// `backend/routes/listings.js:430`. The wizard sends the commonly-used
/// subset; backend defaults take care of the rest (visibility scope,
/// radius, expirations, geocode provenance, …).
public struct CreateListingRequest: Encodable, Sendable {
    public let title: String
    public let description: String?
    public let price: Double?
    public let isFree: Bool
    public let category: String
    public let condition: String?
    public let mediaUrls: [String]
    public let layer: String
    public let listingType: String
    public let latitude: Double?
    public let longitude: Double?
    public let locationName: String?
    public let locationAddress: String?
    /// `neighborhood_only`: a search nearby finds it, and nobody but its seller gets the point. `approx_area`: others get one near it.
    public let locationPrecision: String?
    public let meetupPreference: String?
    public let deliveryAvailable: Bool
    public let isWanted: Bool
    /// An offer of food needs both; the server refuses it without them.
    public let ingredients: [String]?
    public let bestByDate: String?
    /// What the seller confirmed and how it changes hands; left out while `deal_items` is off.
    public let item: ItemFactsBody?
    public let handoff: ItemHandoff?
    /// "Who can see it": the server never answers one that says `private` with a public listing. Left out while `deal_private` is off.
    public let audience: String?
    /// Something wanted: what they would pay at most. It has no price.
    public var budgetMax: Double?

    public init(
        title: String,
        description: String?,
        price: Double?,
        isFree: Bool,
        category: String,
        condition: String?,
        mediaUrls: [String],
        layer: String,
        listingType: String,
        latitude: Double?,
        longitude: Double?,
        locationName: String?,
        locationAddress: String?,
        locationPrecision: String? = nil,
        meetupPreference: String?,
        deliveryAvailable: Bool,
        isWanted: Bool,
        ingredients: [String]? = nil,
        bestByDate: String? = nil,
        item: ItemFactsBody? = nil,
        handoff: ItemHandoff? = nil,
        audience: String? = nil
    ) {
        self.title = title
        self.description = description
        self.price = price
        self.isFree = isFree
        self.category = category
        self.condition = condition
        self.mediaUrls = mediaUrls
        self.layer = layer
        self.listingType = listingType
        self.latitude = latitude
        self.longitude = longitude
        self.locationName = locationName
        self.locationAddress = locationAddress
        self.locationPrecision = locationPrecision
        self.meetupPreference = meetupPreference
        self.deliveryAvailable = deliveryAvailable
        self.isWanted = isWanted
        self.ingredients = ingredients
        self.bestByDate = bestByDate
        self.item = item
        self.handoff = handoff
        self.audience = audience
    }

    private enum CodingKeys: String, CodingKey {
        case title, description, price
        case isFree
        case category, condition
        case mediaUrls
        case layer
        case listingType
        case latitude, longitude
        case locationName
        case locationAddress
        case locationPrecision
        case meetupPreference
        case deliveryAvailable
        case isWanted
        /// `audience` too: the server refuses "private" here, so that nothing private goes up for everybody.
        case ingredients, bestByDate, item, handoff, audience
        case budgetMax
    }
}

/// Envelope from `POST /api/listings` (status 201).
public struct CreateListingResponse: Decodable, Sendable {
    public let message: String?
    public let listing: ListingDTO
}

/// Body for `PATCH /api/listings/:id`. Owner-only update. Mirrors the
/// fields the Snap & Sell wizard collects so the same form can drive
/// create + edit. All fields optional — the backend Joi schema requires
/// `min(1)` so encoding `nil` keys keeps the JSON sparse.
public struct UpdateListingRequest: Encodable, Sendable {
    public let title: String?
    public let description: String?
    public let price: Double?
    public let isFree: Bool?
    public let category: String?
    public let condition: String?
    public let mediaUrls: [String]?
    public let layer: String?
    public let listingType: String?
    /// The place, only where it was changed.
    public let latitude: Double?
    public let longitude: Double?
    public let locationName: String?
    public let locationPrecision: String?
    public let meetupPreference: String?
    public let deliveryAvailable: Bool?
    public let isWanted: Bool?
    public let ingredients: [String]?
    public let bestByDate: String?
    /// Only where the category changed with them: otherwise they go by themselves (`ListingItemEndpoints.save`).
    public let item: ItemFactsBody?
    public let handoff: ItemHandoff?

    /// Its place was changed to one without a point.
    public var clearsPoint = false
    /// Something wanted: what they would pay at most, or nothing said. Its price isn't sent.
    public var asksBudget = false
    public var budgetMax: Double?
    /// "Open to trades" and the wish; sent only where the form asked (`asksTrades`).
    public var asksTrades = false
    public var openToTrades = false
    public var tradePreferences = ""

    public init(
        title: String? = nil,
        description: String? = nil,
        price: Double? = nil,
        isFree: Bool? = nil,
        category: String? = nil,
        condition: String? = nil,
        mediaUrls: [String]? = nil,
        layer: String? = nil,
        listingType: String? = nil,
        latitude: Double? = nil,
        longitude: Double? = nil,
        locationName: String? = nil,
        locationPrecision: String? = nil,
        meetupPreference: String? = nil,
        deliveryAvailable: Bool? = nil,
        isWanted: Bool? = nil,
        ingredients: [String]? = nil,
        bestByDate: String? = nil,
        item: ItemFactsBody? = nil,
        handoff: ItemHandoff? = nil
    ) {
        self.title = title
        self.description = description
        self.price = price
        self.isFree = isFree
        self.category = category
        self.condition = condition
        self.mediaUrls = mediaUrls
        self.layer = layer
        self.listingType = listingType
        self.latitude = latitude
        self.longitude = longitude
        self.locationName = locationName
        self.locationPrecision = locationPrecision
        self.meetupPreference = meetupPreference
        self.deliveryAvailable = deliveryAvailable
        self.isWanted = isWanted
        self.ingredients = ingredients
        self.bestByDate = bestByDate
        self.item = item
        self.handoff = handoff
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(description, forKey: .description)
        if asksBudget {
            // 0 empties it. The server takes away what an older phone sent as the price; one that doesn't know the budget yet
            // then still has that amount.
            try container.encode(budgetMax ?? 0, forKey: .budgetMax)
        } else {
            try container.encodeIfPresent(price, forKey: .price)
        }
        try container.encodeIfPresent(isFree, forKey: .isFree)
        try container.encodeIfPresent(category, forKey: .category)
        try container.encodeIfPresent(condition, forKey: .condition)
        try container.encodeIfPresent(mediaUrls, forKey: .mediaUrls)
        try container.encodeIfPresent(layer, forKey: .layer)
        try container.encodeIfPresent(listingType, forKey: .listingType)
        if clearsPoint {
            // Moved to somewhere without a point: the older one goes, or searches would still find it there.
            try container.encodeNil(forKey: .latitude)
            try container.encodeNil(forKey: .longitude)
        } else {
            try container.encodeIfPresent(latitude, forKey: .latitude)
            try container.encodeIfPresent(longitude, forKey: .longitude)
        }
        try container.encodeIfPresent(locationName, forKey: .locationName)
        try container.encodeIfPresent(locationPrecision, forKey: .locationPrecision)
        try container.encodeIfPresent(meetupPreference, forKey: .meetupPreference)
        try container.encodeIfPresent(deliveryAvailable, forKey: .deliveryAvailable)
        try container.encodeIfPresent(isWanted, forKey: .isWanted)
        try container.encodeIfPresent(ingredients, forKey: .ingredients)
        try container.encodeIfPresent(bestByDate, forKey: .bestByDate)
        try container.encodeIfPresent(item, forKey: .item)
        try container.encodeIfPresent(handoff, forKey: .handoff)
        if asksTrades {
            try container.encode(openToTrades, forKey: .openToTrades)
            try container.encode(tradePreferences, forKey: .tradePreferences)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case title, description, price
        case isFree
        case category, condition
        case mediaUrls
        case layer
        case listingType
        case latitude, longitude
        case locationName
        case locationPrecision
        case meetupPreference
        case deliveryAvailable
        case isWanted
        case ingredients, bestByDate, item, handoff
        case budgetMax
        case openToTrades, tradePreferences
    }
}

/// Envelope from `PATCH /api/listings/:id`.
public struct UpdateListingResponse: Decodable, Sendable {
    public let message: String?
    public let listing: ListingDTO
}

/// Envelope from `POST /api/listings/:id/message`.
public struct MessageListingResponse: Decodable, Sendable {
    public let message: String?
    public let listingMessage: ListingMessageDTO?

    enum CodingKeys: String, CodingKey {
        case message
        case listingMessage = "listing_message"
    }
}

/// One listing-message row.
public struct ListingMessageDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let listingId: String?
    public let buyerId: String?
    public let sellerId: String?
    public let offerAmount: Double?
    public let messageText: String?
    public let status: String?
    public let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id
        case listingId = "listing_id"
        case buyerId = "buyer_id"
        case sellerId = "seller_id"
        case offerAmount = "offer_amount"
        case messageText = "message"
        case status
        case createdAt = "created_at"
    }
}
