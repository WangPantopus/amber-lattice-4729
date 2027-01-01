//
//  PosSyncDTOs.swift
//  Pantopus
//
//  The shop's own till kept in step with its catalog (Wave D, wire contract §6.1 and addendum S1 to S3): Square,
//  Shopify and Stripe Products. No token is ever in an answer.
//

import Foundation

public enum PosProvider: String, Codable, Sendable, Hashable, CaseIterable {
    case square
    case shopify
    case stripeProducts = "stripe_products"
}

/// One provider's row: connected or not.
public struct PosConnectionDTO: Decodable, Sendable, Hashable, Identifiable {
    public let provider: PosProvider
    public let label: String
    /// It can be connected now; else `unavailableReason` says why not.
    public let configured: Bool
    public let connected: Bool
    /// `active`, or `needs_reauth`: the provider stopped taking our sign-in.
    public let status: String?
    public let needsShopDomain: Bool
    /// `not_configured` ("Coming soon") or `payouts_not_ready`.
    public let unavailableReason: String?
    public let merchantLabel: String?
    public let locationId: String?
    public let locations: [Location]
    public let syncsInventory: Bool
    public let pushesOrders: Bool
    public let canPushOrders: Bool
    public let syncedItems: Int
    public let lastSyncedAt: String?
    /// `ok`, `syncing`, `error`, or nil before the first one.
    public let lastSyncStatus: String?
    public let lastSyncError: String?
    /// Which of the shop's own places it is at; nil where that isn't asked (one place, or not Square).
    public let place: RegisterPlaceDTO?

    public var id: String {
        provider.rawValue
    }

    public var needsReconnect: Bool {
        status == "needs_reauth"
    }

    public var isSyncing: Bool {
        lastSyncStatus == "syncing"
    }

    public struct Location: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
    }

    private enum CodingKeys: String, CodingKey {
        case provider, label, configured, connected, status
        case needsShopDomain = "needs_shop_domain"
        case unavailableReason = "unavailable_reason"
        case merchantLabel = "merchant_label"
        case locationId = "external_location_id"
        case locations = "available_locations"
        case syncsInventory = "sync_inventory"
        case pushesOrders = "push_orders"
        case canPushOrders = "push_orders_available"
        case syncedItems = "synced_items_count"
        case lastSyncedAt = "last_synced_at"
        case lastSyncStatus = "last_sync_status"
        case lastSyncError = "last_sync_error"
        case place
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        provider = try c.decode(PosProvider.self, forKey: .provider)
        label = try c.decode(String.self, forKey: .label)
        configured = c.lenient(Bool.self, forKey: .configured) ?? false
        connected = c.lenient(Bool.self, forKey: .connected) ?? false
        status = c.lenient(String.self, forKey: .status)
        needsShopDomain = c.lenient(Bool.self, forKey: .needsShopDomain) ?? (provider == .shopify)
        unavailableReason = c.lenient(String.self, forKey: .unavailableReason)
        merchantLabel = c.lenient(String.self, forKey: .merchantLabel)
        locationId = c.lenient(String.self, forKey: .locationId)
        locations = c.lossyList(Location.self, forKey: .locations)
        syncsInventory = c.lenient(Bool.self, forKey: .syncsInventory) ?? true
        pushesOrders = c.lenient(Bool.self, forKey: .pushesOrders) ?? false
        canPushOrders = c.lenient(Bool.self, forKey: .canPushOrders) ?? (provider != .stripeProducts)
        syncedItems = c.lenient(Int.self, forKey: .syncedItems) ?? 0
        lastSyncedAt = c.lenient(String.self, forKey: .lastSyncedAt)
        lastSyncStatus = c.lenient(String.self, forKey: .lastSyncStatus)
        lastSyncError = c.lenient(String.self, forKey: .lastSyncError)
        place = c.lenient(RegisterPlaceDTO.self, forKey: .place)
    }
}

/// "Which of your places is this register's?", with the server's words for what the answer means.
public struct RegisterPlaceDTO: Decodable, Sendable, Hashable {
    /// The answer that names no place: one count for all of them.
    public static let all = "all"

    public let question: String
    public let places: [PosConnectionDTO.Location]
    /// One of `places`, one that is closed since, `all`, or nil: not said yet.
    public let chosen: String?
    public let text: String?
    /// The chosen place is closed, so its items are sold nowhere.
    public let problem: String?
}

public struct PosConnectionsResponse: Decodable, Sendable, Hashable {
    public let providers: [PosConnectionDTO]

    private enum CodingKeys: String, CodingKey {
        case providers
    }

    public init(from decoder: any Decoder) throws {
        providers = try decoder.container(keyedBy: CodingKeys.self).lossyList(PosConnectionDTO.self, forKey: .providers)
    }
}

public struct PosConnectionResponse: Decodable, Sendable, Hashable {
    public let connection: PosConnectionDTO
}

/// `return_to: app` brings the sign-in page back to `pantopus://pos-connected?…` (addendum S2).
public struct PosConnectBody: Encodable, Sendable, Hashable {
    public let shopDomain: String?

    private enum CodingKeys: String, CodingKey {
        case shopDomain = "shop_domain"
        case returnTo = "return_to"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(shopDomain, forKey: .shopDomain)
        try c.encode("app", forKey: .returnTo)
    }
}

/// Square and Shopify answer where to sign in; Stripe Products is in step already.
public struct PosConnectResponse: Decodable, Sendable, Hashable {
    public let authorizeURL: String?
    public let syncedItems: Int?

    private enum CodingKeys: String, CodingKey {
        case authorizeURL = "authorize_url"
        case syncedItems = "synced_items_count"
    }
}

/// Hands in what the sign-in page came back with: the till is connected only when the person who started it does.
public struct PosConnectFinishBody: Encodable, Sendable, Hashable {
    public let ticket: String
}

public struct PosSyncResponse: Decodable, Sendable, Hashable {
    public let createdCount: Int
    public let updatedCount: Int
    public let archivedCount: Int

    private enum CodingKeys: String, CodingKey {
        case createdCount = "created_count"
        case updatedCount = "updated_count"
        case archivedCount = "archived_count"
    }

    public var changes: Int {
        createdCount + updatedCount + archivedCount
    }
}

/// Only what is set is sent.
public struct PosSettingsBody: Encodable, Sendable, Hashable {
    public var locationId: String?
    public var syncsInventory: Bool?
    public var pushesOrders: Bool?
    public var placeId: String?
    /// How many items set to other places may move there: the number the shop said yes to.
    public var replacesPlaces: Int?

    private enum CodingKeys: String, CodingKey {
        case locationId = "external_location_id"
        case syncsInventory = "sync_inventory"
        case pushesOrders = "push_orders"
        case placeId = "place_id"
        case replacesPlaces = "replace_places"
    }
}

public struct PosDisconnectedResponse: Decodable, Sendable, Hashable {
    public let disconnected: Bool
}
