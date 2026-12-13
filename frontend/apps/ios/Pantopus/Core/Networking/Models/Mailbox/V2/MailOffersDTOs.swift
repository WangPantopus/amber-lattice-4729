//
//  MailOffersDTOs.swift
//  Pantopus
//
//  Local Offers (Wave E): a business's mailer on the Home drawer's shelf, the
//  coupon it carries, the household's offer settings and the Earn summary.
//  Routes: `backend/routes/mailboxV2.js` (`local_offers_shelf` on the Home
//  drawer), `backend/routes/mailOffers.js`, `backend/routes/mailOfferCoupons.js`,
//  `backend/routes/homeMailPreferences.js`, `backend/routes/mailboxEarn.js`.
//  Shapes follow `frontend/packages/api/src/endpoints/mailCampaigns.ts`,
//  `mailCoupons.ts` and `mailCampaignMoney.ts`. Every amount is the server's.
//

import Foundation

// MARK: - The shelf

/// `local_offers_shelf` on `GET /api/mailbox/v2/drawer/home` (first Incoming
/// page). Absent while `business_mail_campaigns` is off for the person, or the
/// household turned local offers off. Never part of `mail`, `total` or the badge.
public struct LocalOffersShelfDTO: Decodable, Sendable, Hashable {
    public let count: Int
    public let unreadCount: Int
    public let items: [LocalOfferItemDTO]
    public let homes: [ShelfHome]

    public struct ShelfHome: Decodable, Sendable, Hashable {
        public let homeId: String
        public let maxOffersPerWeek: Int

        private enum CodingKeys: String, CodingKey {
            case homeId = "home_id"
            case maxOffersPerWeek = "max_offers_per_week"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case count, items, homes
        case unreadCount = "unread_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try (c.decodeIfPresent([LocalOfferItemDTO].self, forKey: .items)) ?? []
        count = try (c.decodeIfPresent(Int.self, forKey: .count)) ?? items.count
        unreadCount = try (c.decodeIfPresent(Int.self, forKey: .unreadCount)) ?? 0
        homes = try (c.decodeIfPresent([ShelfHome].self, forKey: .homes)) ?? []
    }

    public init(count: Int, unreadCount: Int, items: [LocalOfferItemDTO], homes: [ShelfHome] = []) {
        self.count = count
        self.unreadCount = unreadCount
        self.items = items
        self.homes = homes
    }
}

/// The business as a resident sees it on an offer.
public struct LocalOfferBusinessDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let name: String
    public let username: String?
    public let logoUrl: String?
    public let initials: String?
    public let verified: Bool

    private enum CodingKeys: String, CodingKey {
        case id, name, username, initials, verified
        case logoUrl = "logo_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try (c.decodeIfPresent(String.self, forKey: .name)) ?? "A business"
        username = try c.decodeIfPresent(String.self, forKey: .username)
        logoUrl = try c.decodeIfPresent(String.self, forKey: .logoUrl)
        initials = try c.decodeIfPresent(String.self, forKey: .initials)
        verified = try (c.decodeIfPresent(Bool.self, forKey: .verified)) ?? false
    }

    public init(id: String, name: String, username: String? = nil, logoUrl: String? = nil, initials: String? = nil, verified: Bool = true) {
        self.id = id
        self.name = name
        self.username = username
        self.logoUrl = logoUrl
        self.initials = initials
        self.verified = verified
    }

    /// Two letters for the monogram: the server's, else from the name.
    public var monogram: String {
        if let initials, !initials.isEmpty { return initials }
        let letters = name.split(separator: " ").prefix(2).compactMap(\.first)
        return String(letters).uppercased()
    }
}

/// One row of the shelf.
public struct LocalOfferItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let deliveryId: String
    public let campaignId: String
    /// `offer`: a neighborhood mailer to the Home. `customer_note`: a free note to this person.
    public let kind: String
    public let homeId: String?
    public let format: String
    public let status: String
    public let unread: Bool
    public let expiresAt: String?
    public let daysLeft: Int
    public let business: LocalOfferBusinessDTO
    public let headline: String?
    public let subline: String?
    /// "25% OFF"; nil for a postcard or a note.
    public let offerPill: String?
    public let distanceMiles: Double?
    public let clipped: Bool

    public var id: String {
        deliveryId
    }

    private enum CodingKeys: String, CodingKey {
        case kind, format, status, unread, business, headline, subline, clipped
        case deliveryId = "delivery_id"
        case campaignId = "campaign_id"
        case homeId = "home_id"
        case expiresAt = "expires_at"
        case daysLeft = "days_left"
        case offerPill = "offer_pill"
        case distanceMiles = "distance_miles"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deliveryId = try c.decode(String.self, forKey: .deliveryId)
        campaignId = try (c.decodeIfPresent(String.self, forKey: .campaignId)) ?? ""
        kind = try (c.decodeIfPresent(String.self, forKey: .kind)) ?? "offer"
        homeId = try c.decodeIfPresent(String.self, forKey: .homeId)
        format = try (c.decodeIfPresent(String.self, forKey: .format)) ?? "coupon"
        status = try (c.decodeIfPresent(String.self, forKey: .status)) ?? "delivered"
        unread = try (c.decodeIfPresent(Bool.self, forKey: .unread)) ?? false
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        daysLeft = try (c.decodeIfPresent(Int.self, forKey: .daysLeft)) ?? 0
        business = try c.decode(LocalOfferBusinessDTO.self, forKey: .business)
        headline = try c.decodeIfPresent(String.self, forKey: .headline)
        subline = try c.decodeIfPresent(String.self, forKey: .subline)
        offerPill = try c.decodeIfPresent(String.self, forKey: .offerPill)
        distanceMiles = try c.decodeIfPresent(Double.self, forKey: .distanceMiles)
        clipped = try (c.decodeIfPresent(Bool.self, forKey: .clipped)) ?? false
    }
}

// MARK: - The offer

/// The campaign's creative, locked once the campaign is funded.
public struct LocalOfferCreativeDTO: Decodable, Sendable, Hashable {
    public let format: String
    public let headline: String?
    public let subline: String?
    public let body: String?
    public let heroImageUrl: String?
    public let finePrint: String?
    public let ctaLabel: String?
    public let ctaUrl: String?
    /// "25% OFF", "$5 OFF", "FREE COOKIE", "BOGO"; nil for a piece with no coupon.
    public let discountLabel: String?
    public let discountType: String?
    public let minPurchaseCents: Int
    /// `order`, `qr` or `both`; nil for a piece with no coupon.
    public let redemptionMode: String?
    public let orderTarget: OrderTarget?

    public struct OrderTarget: Decodable, Sendable, Hashable {
        public let kind: String?
        public let id: String?
    }

    private enum CodingKeys: String, CodingKey {
        case format, headline, subline, body
        case heroImageUrl = "hero_image_url"
        case finePrint = "fine_print"
        case ctaLabel = "cta_label"
        case ctaUrl = "cta_url"
        case discountLabel = "discount_label"
        case discountType = "discount_type"
        case minPurchaseCents = "min_purchase_cents"
        case redemptionMode = "redemption_mode"
        case orderTarget = "order_target"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        format = try (c.decodeIfPresent(String.self, forKey: .format)) ?? "coupon"
        headline = try c.decodeIfPresent(String.self, forKey: .headline)
        subline = try c.decodeIfPresent(String.self, forKey: .subline)
        body = try c.decodeIfPresent(String.self, forKey: .body)
        heroImageUrl = try c.decodeIfPresent(String.self, forKey: .heroImageUrl)
        finePrint = try c.decodeIfPresent(String.self, forKey: .finePrint)
        ctaLabel = try c.decodeIfPresent(String.self, forKey: .ctaLabel)
        ctaUrl = try c.decodeIfPresent(String.self, forKey: .ctaUrl)
        discountLabel = try c.decodeIfPresent(String.self, forKey: .discountLabel)
        discountType = try c.decodeIfPresent(String.self, forKey: .discountType)
        minPurchaseCents = try (c.decodeIfPresent(Int.self, forKey: .minPurchaseCents)) ?? 0
        redemptionMode = try c.decodeIfPresent(String.self, forKey: .redemptionMode)
        orderTarget = try c.decodeIfPresent(OrderTarget.self, forKey: .orderTarget)
    }

    public var isCoupon: Bool {
        discountLabel != nil && redemptionMode != nil
    }

    public var canOrderOnline: Bool {
        redemptionMode == "order" || redemptionMode == "both"
    }

    public var canShowQR: Bool {
        redemptionMode == "qr" || redemptionMode == "both"
    }
}

/// The home's coupon for an offer (one per home per campaign).
public struct LocalOfferRedemptionDTO: Decodable, Sendable, Hashable {
    /// Sent as `offer_redemption_id` to a business checkout.
    public let id: String
    /// `clipped`, `reserved`, `redeemed`, `expired` or `cancelled`.
    public let status: String
    public let reservedUntil: String?
    public let redeemedAt: String?
    public let discountAppliedCents: Int?
    public let orderTotalCents: Int?
    /// `online` or `in_store`, once redeemed.
    public let place: String?

    private enum CodingKeys: String, CodingKey {
        case id, status
        case reservedUntil = "reserved_until"
        case redeemedAt = "redeemed_at"
        case discountAppliedCents = "discount_applied_cents"
        case orderTotalCents = "order_total_cents"
        case place = "where"
    }

    public var isRedeemed: Bool {
        status == "redeemed"
    }
}

/// An offer as the resident's screen draws it.
public struct LocalOfferDTO: Decodable, Sendable, Hashable, Identifiable {
    public let deliveryId: String
    public let campaignId: String
    /// `delivered`, `opened`, `verified_read`, `clipped`, `redeemed` or `expired`.
    public let status: String
    public let expiresAt: String?
    public let daysLeft: Int
    public let clippedAt: String?
    public let redeemedAt: String?
    /// The coupon's letter in the Vault, once saved there.
    public let vaultMailId: String?
    public let business: LocalOfferBusinessDTO
    public let creative: LocalOfferCreativeDTO
    public let redemption: LocalOfferRedemptionDTO?

    public var id: String {
        deliveryId
    }

    private enum CodingKeys: String, CodingKey {
        case status, business, creative, redemption
        case deliveryId = "delivery_id"
        case campaignId = "campaign_id"
        case expiresAt = "expires_at"
        case daysLeft = "days_left"
        case clippedAt = "clipped_at"
        case redeemedAt = "redeemed_at"
        case vaultMailId = "vault_mail_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deliveryId = try c.decode(String.self, forKey: .deliveryId)
        campaignId = try (c.decodeIfPresent(String.self, forKey: .campaignId)) ?? ""
        status = try (c.decodeIfPresent(String.self, forKey: .status)) ?? "delivered"
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        daysLeft = try (c.decodeIfPresent(Int.self, forKey: .daysLeft)) ?? 0
        clippedAt = try c.decodeIfPresent(String.self, forKey: .clippedAt)
        redeemedAt = try c.decodeIfPresent(String.self, forKey: .redeemedAt)
        vaultMailId = try c.decodeIfPresent(String.self, forKey: .vaultMailId)
        business = try c.decode(LocalOfferBusinessDTO.self, forKey: .business)
        creative = try c.decode(LocalOfferCreativeDTO.self, forKey: .creative)
        redemption = try c.decodeIfPresent(LocalOfferRedemptionDTO.self, forKey: .redemption)
    }

    public var isExpired: Bool {
        status == "expired"
    }

    public var isRedeemed: Bool {
        status == "redeemed" || redemption?.isRedeemed == true
    }
}

/// `GET /api/mailbox/v2/offers/:deliveryId` → `{ offer }`.
public struct LocalOfferResponse: Decodable, Sendable, Hashable {
    public let offer: LocalOfferDTO
}
