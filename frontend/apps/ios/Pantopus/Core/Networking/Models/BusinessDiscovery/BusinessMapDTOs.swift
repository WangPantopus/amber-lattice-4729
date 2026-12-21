//
//  BusinessMapDTOs.swift
//  Pantopus
//
//  The business map's answers (build contract `docs/product/business-discovery-map/CONTRACT.md` §5 to §8): the map
//  view with its listings, one listing's card, the list's listings in search, and a report. Every field past the
//  marker's own is read leniently: a server from before the business map answers without them, and the map is then
//  the Pantopus businesses alone.
//

import Foundation

// MARK: - The map (§5)

/// `GET /api/businesses/map?listings=1`.
public struct BusinessMapResponse: Decodable, Sendable, Hashable {
    public let markers: [BusinessMapMarker]
    /// `pins`, `cells` or `zoom_in`; nil from a server that doesn't know listings (the switch off). The server picks it.
    public let listingsMode: String?
    public let listings: [BusinessMapListing]
    public let cells: [BusinessMapCell]
    public let listingsTotal: Int?
    public let listingsTruncated: Bool
    public let release: String?
    public let attribution: String?

    private enum CodingKeys: String, CodingKey {
        case markers, listings, cells, release, attribution
        case listingsMode = "listings_mode"
        case listingsTotal = "listings_total"
        case listingsTruncated = "listings_truncated"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        markers = c.lossyList(BusinessMapMarker.self, forKey: .markers)
        listingsMode = c.lenient(String.self, forKey: .listingsMode)
        listings = c.lossyList(BusinessMapListing.self, forKey: .listings)
        cells = c.lossyList(BusinessMapCell.self, forKey: .cells)
        listingsTotal = c.lenient(Int.self, forKey: .listingsTotal)
        listingsTruncated = c.lenient(Bool.self, forKey: .listingsTruncated) ?? false
        release = c.lenient(String.self, forKey: .release)
        attribution = c.lenient(String.self, forKey: .attribution)
    }
}

/// A business on Pantopus, as the map draws it.
public struct BusinessMapMarker: Decodable, Sendable, Hashable, Identifiable {
    public let businessUserId: String
    public let username: String?
    public let name: String
    public let profilePictureUrl: String?
    public let latitude: Double
    public let longitude: Double
    public let categories: [String]
    public let businessType: String?
    public let averageRating: Double?
    public let reviewCount: Int
    public let isOpenNow: Bool?
    public let verified: Bool
    /// The catalog listing it claimed, if any (its pin stands for that listing).
    public let listingId: String?
    /// The group of section 3 of the contract.
    public let group: String?
    /// How many live Business Moments the caller may see (contract §11); 0 while Moments are off for them.
    public let activeMomentCount: Int
    /// The newest of them, or nil.
    public let latestMoment: BusinessLiveMoment?
    /// What of its catalog matched the search, at most three (Wave D).
    public let matchedItems: [MatchedCatalogItemDTO]

    public var id: String {
        businessUserId
    }

    private enum CodingKeys: String, CodingKey {
        case businessUserId = "business_user_id"
        case username, name, latitude, longitude, categories, verified, group
        case profilePictureUrl = "profile_picture_url"
        case businessType = "business_type"
        case averageRating = "average_rating"
        case reviewCount = "review_count"
        case isOpenNow = "is_open_now"
        case listingId = "listing_id"
        case activeMomentCount = "active_moment_count"
        case latestMoment = "latest_moment"
        case matchedItems = "matched_items"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        businessUserId = try c.decode(String.self, forKey: .businessUserId)
        username = c.lenient(String.self, forKey: .username)
        name = c.lenient(String.self, forKey: .name) ?? username.map { "@\($0)" } ?? "Business"
        profilePictureUrl = c.lenient(String.self, forKey: .profilePictureUrl)
        latitude = try c.decode(Double.self, forKey: .latitude)
        longitude = try c.decode(Double.self, forKey: .longitude)
        categories = c.lenient([String].self, forKey: .categories) ?? []
        businessType = c.lenient(String.self, forKey: .businessType)
        averageRating = c.lenient(Double.self, forKey: .averageRating)
        reviewCount = c.lenient(Int.self, forKey: .reviewCount) ?? 0
        isOpenNow = c.lenient(Bool.self, forKey: .isOpenNow)
        verified = c.lenient(Bool.self, forKey: .verified) ?? false
        listingId = c.lenient(String.self, forKey: .listingId)
        group = c.lenient(String.self, forKey: .group)
        activeMomentCount = c.lenient(Int.self, forKey: .activeMomentCount) ?? 0
        latestMoment = c.lenient(BusinessLiveMoment.self, forKey: .latestMoment)
        matchedItems = c.lossyList(MatchedCatalogItemDTO.self, forKey: .matchedItems)
    }

    public init(
        businessUserId: String,
        username: String?,
        name: String,
        latitude: Double,
        longitude: Double,
        categories: [String],
        isOpenNow: Bool?,
        verified: Bool,
        group: String?
    ) {
        self.businessUserId = businessUserId
        self.username = username
        self.name = name
        profilePictureUrl = nil
        self.latitude = latitude
        self.longitude = longitude
        self.categories = categories
        businessType = nil
        averageRating = nil
        reviewCount = 0
        self.isOpenNow = isOpenNow
        self.verified = verified
        listingId = nil
        self.group = group
        activeMomentCount = 0
        latestMoment = nil
        matchedItems = []
    }
}

/// A live Business Moment (Wave B) as the business map shows it (contract §11): on a marker (`latest_moment`, with
/// `action_label`) and on a business's public profile (`active_moments`, with the hydrated `action`).
public struct BusinessLiveMoment: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// photo, video or text.
    public let kind: String
    public let thumbnailUrl: String?
    /// One line for the card: the caption, or a text Moment's words.
    public let line: String?
    /// A text Moment's colour (teal, sky, green, amber, rose, slate).
    public let background: String?
    public let expiresAt: String
    /// The action chip's words while its target is open.
    public let actionLabel: String?

    private enum CodingKeys: String, CodingKey {
        case id, kind, caption, text, background, action
        case thumbnailUrl = "thumbnail_url"
        case expiresAt = "expires_at"
        case actionLabel = "action_label"
    }

    private struct Action: Decodable {
        let label: String?
        let status: String?
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = c.lenient(String.self, forKey: .kind) ?? "photo"
        thumbnailUrl = c.lenient(String.self, forKey: .thumbnailUrl)
        line = c.lenient(String.self, forKey: .caption) ?? c.lenient(String.self, forKey: .text)
        background = c.lenient(String.self, forKey: .background)
        expiresAt = try c.decode(String.self, forKey: .expiresAt)
        let action = c.lenient(Action.self, forKey: .action)
        actionLabel = c.lenient(String.self, forKey: .actionLabel) ?? (action?.status == "active" ? action?.label : nil)
    }

    /// When it ends, or nil when the time can't be read.
    public var expiresAtDate: Date? {
        MomentTime.parse(expiresAt)
    }
}

/// A business's booking page while customers can book it (contract §11).
public struct BusinessBookingPage: Decodable, Sendable, Hashable {
    public let enabled: Bool
    public let slug: String
    public let bookableServiceCount: Int
    /// How many of them take no money to book; nil from an older server.
    public let freeServiceCount: Int?

    private enum CodingKeys: String, CodingKey {
        case enabled, slug
        case bookableServiceCount = "bookable_service_count"
        case freeServiceCount = "free_service_count"
    }
}

/// A listing not claimed yet, as the map draws it (`listings_mode` `pins`).
public struct BusinessMapListing: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let group: String?
    public let category: String?
    public let lat: Double
    public let lng: Double
    /// true, false, or nil when its hours aren't known: never guessed.
    public let openNow: Bool?
    public let brand: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, group, category, lat, lng, brand
        case openNow = "open_now"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        group = c.lenient(String.self, forKey: .group)
        category = c.lenient(String.self, forKey: .category)
        lat = try c.decode(Double.self, forKey: .lat)
        lng = try c.decode(Double.self, forKey: .lng)
        openNow = c.lenient(Bool.self, forKey: .openNow)
        brand = c.lenient(String.self, forKey: .brand)
    }

    /// A listing of the list's search, drawn on the map; one that serves an area (no point) has none.
    public init?(_ found: BusinessMapSearchListing) {
        guard !found.servesArea, let lat = found.lat, let lng = found.lng else { return nil }
        id = found.id
        name = found.name
        group = found.group
        category = found.category
        self.lat = lat
        self.lng = lng
        openNow = found.openNow
        brand = nil
    }

    public init(
        id: String,
        name: String,
        group: String?,
        category: String?,
        lat: Double,
        lng: Double,
        openNow: Bool?,
        brand: String? = nil
    ) {
        self.id = id
        self.name = name
        self.group = group
        self.category = category
        self.lat = lat
        self.lng = lng
        self.openNow = openNow
        self.brand = brand
    }
}

/// How many businesses one area holds (`listings_mode` `cells`); drawn as a count bubble at its point.
public struct BusinessMapCell: Decodable, Sendable, Hashable, Identifiable {
    public let cell: String
    public let lat: Double
    public let lng: Double
    public let count: Int

    public var id: String {
        cell
    }
}

// MARK: - One listing (§6)

/// `GET /api/businesses/listings/:id`.
public struct BusinessListingResponse: Decodable, Sendable, Hashable {
    public let listing: BusinessListingDetail
    public let attribution: String?
}

public struct BusinessListingDetail: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let brand: String?
    public let group: String?
    public let category: String?
    /// nil for a home-based business: its street is never shown.
    public let street: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    public let lat: Double?
    public let lng: Double?
    public let servesArea: Bool
    public let phoneE164: String?
    public let website: String?
    /// Social pages by network ("facebook", "instagram" …), each a link.
    public let socials: [String: String]
    public let openNow: Bool?
    /// "Open · closes 6 PM", from the server.
    public let openLine: String?
    public let hoursSource: String?
    public let officialLines: [BusinessListingOfficialLine]
    public let sourceLabel: String?
    public let sourceDate: String?
    public let claimCandidateId: String?
    public let claimedBy: BusinessListingClaimedBy?

    private enum CodingKeys: String, CodingKey {
        case id, name, brand, group, category, street, city, state, zipcode, lat, lng, website, socials
        case servesArea = "serves_area"
        case phoneE164 = "phone_e164"
        case openNow = "open_now"
        case openLine = "open_line"
        case hoursSource = "hours_source"
        case officialLines = "official_lines"
        case sourceLabel = "source_label"
        case sourceDate = "source_date"
        case claimCandidateId = "claim_candidate_id"
        case claimedBy = "claimed_by"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        brand = c.lenient(String.self, forKey: .brand)
        group = c.lenient(String.self, forKey: .group)
        category = c.lenient(String.self, forKey: .category)
        street = c.lenient(String.self, forKey: .street)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        zipcode = c.lenient(String.self, forKey: .zipcode)
        lat = c.lenient(Double.self, forKey: .lat)
        lng = c.lenient(Double.self, forKey: .lng)
        servesArea = c.lenient(Bool.self, forKey: .servesArea) ?? false
        phoneE164 = c.lenient(String.self, forKey: .phoneE164)
        website = c.lenient(String.self, forKey: .website)
        // A social network with something other than a link (null, an object) is left out, not the whole card.
        let raw = c.lenient([String: JSONValue].self, forKey: .socials) ?? [:]
        socials = raw.compactMapValues { if case let .string(link) = $0, !link.isEmpty { link } else { nil } }
        openNow = c.lenient(Bool.self, forKey: .openNow)
        openLine = c.lenient(String.self, forKey: .openLine)
        hoursSource = c.lenient(String.self, forKey: .hoursSource)
        officialLines = c.lossyList(BusinessListingOfficialLine.self, forKey: .officialLines)
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
        sourceDate = c.lenient(String.self, forKey: .sourceDate)
        claimCandidateId = c.lenient(String.self, forKey: .claimCandidateId)
        claimedBy = c.lenient(BusinessListingClaimedBy.self, forKey: .claimedBy)
    }
}

/// "Food inspection: Pass · county health record, October 2026": only on an exact tie to the official record.
public struct BusinessListingOfficialLine: Decodable, Sendable, Hashable {
    public let label: String
    public let value: String
    public let sourceLabel: String?
    public let checkedOn: String?

    private enum CodingKeys: String, CodingKey {
        case label, value
        case sourceLabel = "source_label"
        case checkedOn = "checked_on"
    }
}

/// The listing was claimed: its business's page opens instead.
public struct BusinessListingClaimedBy: Decodable, Sendable, Hashable {
    public let businessUserId: String
    public let username: String?

    private enum CodingKeys: String, CodingKey {
        case businessUserId = "business_user_id"
        case username
    }
}

// MARK: - The list (§7)

/// `GET /api/businesses/search?listings=1&south=…`: the Pantopus businesses in `results` (as today), the listings
/// after them.
public struct BusinessMapSearchResponse: Decodable, Sendable, Hashable {
    public let results: [BusinessDiscoverySearchResponse.Item]
    public let hasMoreResults: Bool
    public let listings: [BusinessMapSearchListing]
    public let listingsTotal: Int?
    public let listingsPage: Int
    public let listingsHasMore: Bool
    /// True when the panned box held no matches and the server widened via FTS5 around center.
    public let expandedSearch: Bool

    private enum CodingKeys: String, CodingKey {
        case results, pagination, listings
        case listingsTotal = "listings_total"
        case listingsPage = "listings_page"
        case listingsHasMore = "listings_has_more"
        case expandedSearch = "expanded_search"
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
        expandedSearch = c.lenient(Bool.self, forKey: .expandedSearch) ?? false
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

// MARK: - Report (§8)

/// `POST /api/businesses/listings/:id/reports` body.
public struct BusinessListingReportBody: Encodable, Sendable, Hashable {
    public let kind: String
    public let note: String?
}

// MARK: - Neighbor Business Submission (Step 6a)

/// `POST /api/businesses/listings/submissions` body.
public struct BusinessListingSubmissionBody: Encodable, Sendable, Hashable {
    public let name: String
    public let categoryGroup: String
    public let street: String
    public let city: String
    public let state: String
    public let zipcode: String
    public let phone: String?
    public let website: String?
    public let note: String?

    private enum CodingKeys: String, CodingKey {
        case name, street, city, state, zipcode, phone, website, note
        case categoryGroup = "category_group"
    }
}

public struct BusinessListingSubmissionResponse: Decodable, Sendable, Hashable {
    public struct Submission: Decodable, Sendable, Hashable {
        public let id: String
        public let pantopusId: String
        public let status: String

        private enum CodingKeys: String, CodingKey {
            case id, status
            case pantopusId = "pantopus_id"
        }
    }

    public let submission: Submission
}
