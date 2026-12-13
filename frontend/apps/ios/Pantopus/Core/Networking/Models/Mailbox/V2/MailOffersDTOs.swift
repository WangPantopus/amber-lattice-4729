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

// MARK: - The timed read

/// `POST …/read/start` body.
public struct OfferReadStartRequest: Encodable, Sendable {
    public let deviceId: String?
    public let platform: String

    private enum CodingKeys: String, CodingKey {
        case platform
        case deviceId = "device_id"
    }

    public init(deviceId: String?, platform: String = "ios") {
        self.deviceId = deviceId
        self.platform = platform
    }
}

/// `POST …/read/start` answer: the session, its nonce (kept in memory only) and the offer.
public struct OfferReadStartResponse: Decodable, Sendable, Hashable {
    public let sessionId: String
    public let sessionNonce: String
    /// The first heartbeat goes no sooner than this (4000).
    public let heartbeatAfterMs: Int
    /// A read counts from this much foreground time (8000).
    public let verifiedAfterMs: Int
    /// True only where paid reads are on for the reader and the home hasn't had this campaign's read.
    public let earnEligible: Bool
    public let earnRewardCents: Int
    public let offer: LocalOfferDTO

    private enum CodingKeys: String, CodingKey {
        case offer
        case sessionId = "session_id"
        case sessionNonce = "session_nonce"
        case heartbeatAfterMs = "heartbeat_after_ms"
        case verifiedAfterMs = "verified_after_ms"
        case earnEligible = "earn_eligible"
        case earnRewardCents = "earn_reward_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sessionId = try c.decode(String.self, forKey: .sessionId)
        sessionNonce = try c.decode(String.self, forKey: .sessionNonce)
        heartbeatAfterMs = try (c.decodeIfPresent(Int.self, forKey: .heartbeatAfterMs)) ?? 4000
        verifiedAfterMs = try (c.decodeIfPresent(Int.self, forKey: .verifiedAfterMs)) ?? 8000
        earnEligible = try (c.decodeIfPresent(Bool.self, forKey: .earnEligible)) ?? false
        earnRewardCents = try (c.decodeIfPresent(Int.self, forKey: .earnRewardCents)) ?? 0
        offer = try c.decode(LocalOfferDTO.self, forKey: .offer)
    }
}

/// `POST …/read/heartbeat` and `…/read/close` body (`active_time_ms` on close only).
public struct OfferReadBeatRequest: Encodable, Sendable {
    public let sessionId: String
    public let sessionNonce: String
    public let activeTimeMs: Int?

    private enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case sessionNonce = "session_nonce"
        case activeTimeMs = "active_time_ms"
    }

    public init(sessionId: String, sessionNonce: String, activeTimeMs: Int? = nil) {
        self.sessionId = sessionId
        self.sessionNonce = sessionNonce
        self.activeTimeMs = activeTimeMs
    }
}

/// `POST …/read/heartbeat` answer.
public struct OfferReadHeartbeatResponse: Decodable, Sendable, Hashable {
    public let counted: Bool
    public let retryAfterMs: Int?

    private enum CodingKeys: String, CodingKey {
        case counted
        case retryAfterMs = "retry_after_ms"
    }
}

/// `POST …/read/close` answer: the server's verdict.
public struct OfferReadCloseResponse: Decodable, Sendable, Hashable {
    public let verified: Bool
    public let reason: String?
    /// The home's pending reward, where paid reads are on.
    public let earn: Earn?

    public struct Earn: Decodable, Sendable, Hashable {
        public let status: String
        public let amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case status
            case amountCents = "amount_cents"
        }
    }
}

// MARK: - Clip, QR, dismiss

/// `POST …/clip` body.
public struct OfferClipRequest: Encodable, Sendable {
    public let saveToVault: Bool

    private enum CodingKeys: String, CodingKey {
        case saveToVault = "save_to_vault"
    }

    public init(saveToVault: Bool) {
        self.saveToVault = saveToVault
    }
}

/// `POST …/clip` answer.
public struct OfferClipResponse: Decodable, Sendable, Hashable {
    public let offer: LocalOfferDTO
    public let redemption: LocalOfferRedemptionDTO
    public let vaultMailId: String?

    private enum CodingKeys: String, CodingKey {
        case offer, redemption
        case vaultMailId = "vault_mail_id"
    }
}

/// `GET …/qr` answer: the rotating in-store QR and the code a cashier can type.
public struct OfferQRResponse: Decodable, Sendable, Hashable {
    /// `ptp:cpn:v1:<redemption id>:<expiry>:<signature>`: drawn as the QR.
    public let qrPayload: String
    public let expiresAt: String?
    /// Ask again after this many seconds while the screen stays open (240).
    public let refreshAfterSeconds: Int
    /// "BO-7K9M-2P4X".
    public let manualCode: String
    public let redemptionId: String

    private enum CodingKeys: String, CodingKey {
        case qrPayload = "qr_payload"
        case expiresAt = "expires_at"
        case refreshAfterSeconds = "refresh_after_seconds"
        case manualCode = "manual_code"
        case redemptionId = "redemption_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        qrPayload = try c.decode(String.self, forKey: .qrPayload)
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        refreshAfterSeconds = try (c.decodeIfPresent(Int.self, forKey: .refreshAfterSeconds)) ?? 240
        manualCode = try c.decode(String.self, forKey: .manualCode)
        redemptionId = try c.decode(String.self, forKey: .redemptionId)
    }
}

/// `POST …/dismiss` body.
public struct OfferDismissRequest: Encodable, Sendable {
    public let stopBusiness: Bool

    private enum CodingKeys: String, CodingKey {
        case stopBusiness = "stop_business"
    }

    public init(stopBusiness: Bool) {
        self.stopBusiness = stopBusiness
    }
}

/// `POST …/dismiss` answer.
public struct OfferDismissResponse: Decodable, Sendable, Hashable {
    public let dismissed: Bool
}

/// `POST …/release` answer; only that it answered matters here.
public struct OfferReleaseResponse: Decodable, Sendable, Hashable {
    public let released: Bool
}

// MARK: - The household's settings

/// A household's offer settings (`HomeMailPreferences`).
public struct HomeMailPreferencesDTO: Decodable, Sendable, Hashable {
    public let homeId: String
    public let allowLocalOffers: Bool
    /// 0 to 10 from the app; 5 until the household chooses.
    public let maxOffersPerWeek: Int
    public let preferredCategories: [String]
    public let blockedBusinessIds: [String]
    public let blockedBusinesses: [Blocked]

    public struct Blocked: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
    }

    private enum CodingKeys: String, CodingKey {
        case homeId = "home_id"
        case allowLocalOffers = "allow_local_offers"
        case maxOffersPerWeek = "max_offers_per_week"
        case preferredCategories = "preferred_categories"
        case blockedBusinessIds = "blocked_business_ids"
        case blockedBusinesses = "blocked_businesses"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        homeId = try c.decode(String.self, forKey: .homeId)
        allowLocalOffers = try (c.decodeIfPresent(Bool.self, forKey: .allowLocalOffers)) ?? true
        maxOffersPerWeek = try (c.decodeIfPresent(Int.self, forKey: .maxOffersPerWeek)) ?? 5
        preferredCategories = try (c.decodeIfPresent([String].self, forKey: .preferredCategories)) ?? []
        blockedBusinessIds = try (c.decodeIfPresent([String].self, forKey: .blockedBusinessIds)) ?? []
        blockedBusinesses = try (c.decodeIfPresent([Blocked].self, forKey: .blockedBusinesses)) ?? []
    }
}

/// `GET` / `PATCH /api/homes/:homeId/mail-preferences` answer.
public struct HomeMailPreferencesResponse: Decodable, Sendable, Hashable {
    public let preferences: HomeMailPreferencesDTO
    /// The Home's owner or an admin; others read only.
    public let canEdit: Bool

    private enum CodingKeys: String, CodingKey {
        case preferences
        case canEdit = "can_edit"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        preferences = try c.decode(HomeMailPreferencesDTO.self, forKey: .preferences)
        canEdit = try (c.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? false
    }
}

/// `PATCH /api/homes/:homeId/mail-preferences` body: only what changed.
public struct HomeMailPreferencesPatch: Encodable, Sendable {
    public var allowLocalOffers: Bool?
    public var maxOffersPerWeek: Int?
    public var blockedBusinessIds: [String]?

    private enum CodingKeys: String, CodingKey {
        case allowLocalOffers = "allow_local_offers"
        case maxOffersPerWeek = "max_offers_per_week"
        case blockedBusinessIds = "blocked_business_ids"
    }

    public init(allowLocalOffers: Bool? = nil, maxOffersPerWeek: Int? = nil, blockedBusinessIds: [String]? = nil) {
        self.allowLocalOffers = allowLocalOffers
        self.maxOffersPerWeek = maxOffersPerWeek
        self.blockedBusinessIds = blockedBusinessIds
    }
}

// MARK: - Paying with the coupon (the business's counter)

/// `GET /api/pay-links/b/:username`: the business's counter and whether it takes payments here now.
public struct CounterPageResponse: Decodable, Sendable, Hashable {
    public let open: Bool
    public let minCents: Int
    public let maxCents: Int

    private enum CodingKeys: String, CodingKey {
        case open
        case minCents = "min_cents"
        case maxCents = "max_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        open = try (c.decodeIfPresent(Bool.self, forKey: .open)) ?? false
        minCents = try (c.decodeIfPresent(Int.self, forKey: .minCents)) ?? 100
        maxCents = try (c.decodeIfPresent(Int.self, forKey: .maxCents)) ?? 500_000
    }
}

/// `POST /api/businesses/:businessId/counter-pay/quote` and `…/counter-pay` body.
public struct CounterPayRequest: Encodable, Sendable {
    public let amountCents: Int
    public let tipCents: Int
    public let expectedTotalCents: Int?
    public let clientRequestId: String?
    public let offerRedemptionId: String?

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
        case tipCents = "tip_cents"
        case expectedTotalCents = "expected_total_cents"
        case clientRequestId = "client_request_id"
        case offerRedemptionId = "offer_redemption_id"
    }

    public init(
        amountCents: Int,
        tipCents: Int = 0,
        expectedTotalCents: Int? = nil,
        clientRequestId: String? = nil,
        offerRedemptionId: String?
    ) {
        self.amountCents = amountCents
        self.tipCents = tipCents
        self.expectedTotalCents = expectedTotalCents
        self.clientRequestId = clientRequestId
        self.offerRedemptionId = offerRedemptionId
    }
}

/// `POST /api/businesses/:businessId/counter-pay` answer: the payment sheet and the invoice it pays.
public struct CounterPayResponse: Decodable, Sendable, Hashable {
    public let clientSecret: String?
    public let invoiceId: String?
    public let customerId: String?
    public let ephemeralKey: String?
    public let publishableKey: String?

    private enum CodingKeys: String, CodingKey {
        case clientSecret = "client_secret"
        case invoiceId = "invoice_id"
        case customerId = "customer_id"
        case ephemeralKey = "ephemeral_key"
        case publishableKey = "publishable_key"
    }
}

// MARK: - Earn (tier E3)

/// `GET /api/mailbox/v2/earn/summary` → `{ earn }`. 404 unless Earn is open where the person lives.
public struct MailEarnSummaryResponse: Decodable, Sendable, Hashable {
    public let earn: MailEarnSummaryDTO
}

public struct MailEarnSummaryDTO: Decodable, Sendable, Hashable {
    public let rewardCents: Int
    /// The person's own switch, "Earn from verified local mailers"; nil from a server without it.
    public let optedIn: Bool?
    public let wallet: Wallet
    public let clearing: Clearing
    public let recent: [Item]
    public let thisMonthText: String
    public let lifetimeText: String
    public let tax: Tax

    public struct Wallet: Decodable, Sendable, Hashable {
        public let availableCents: Int
        public let availableText: String
        public let frozen: Bool
        public let cashOutMinCents: Int
        public let canCashOut: Bool

        private enum CodingKeys: String, CodingKey {
            case frozen
            case availableCents = "available_cents"
            case availableText = "available_text"
            case cashOutMinCents = "cash_out_min_cents"
            case canCashOut = "can_cash_out"
        }
    }

    public struct Clearing: Decodable, Sendable, Hashable {
        public let totalCents: Int
        public let totalText: String
        public let count: Int
        public let hours: Int
        public let items: [Item]

        private enum CodingKeys: String, CodingKey {
            case count, hours, items
            case totalCents = "total_cents"
            case totalText = "total_text"
        }
    }

    public struct Item: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let businessName: String
        public let amountText: String
        public let readAt: String?
        public let clearsAt: String?
        public let paidAt: String?

        private enum CodingKeys: String, CodingKey {
            case id
            case businessName = "business_name"
            case amountText = "amount_text"
            case readAt = "read_at"
            case clearsAt = "clears_at"
            case paidAt = "paid_at"
        }
    }

    public struct Tax: Decodable, Sendable, Hashable {
        public let year: Int
        public let ytdCents: Int
        public let ytdText: String
        public let thresholdCents: Int
        public let thresholdReached: Bool
        public let taxInfoRequired: Bool

        private enum CodingKeys: String, CodingKey {
            case year
            case ytdCents = "ytd_cents"
            case ytdText = "ytd_text"
            case thresholdCents = "threshold_cents"
            case thresholdReached = "threshold_reached"
            case taxInfoRequired = "tax_info_required"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case wallet, clearing, recent, tax
        case rewardCents = "reward_cents"
        case optedIn = "opted_in"
        case thisMonthText = "this_month_text"
        case lifetimeText = "lifetime_text"
    }
}

/// `PATCH /api/mailbox/v2/earn/preference` body and answer: `{ opted_in }`.
public struct MailEarnPreference: Codable, Sendable, Hashable {
    public let optedIn: Bool

    private enum CodingKeys: String, CodingKey {
        case optedIn = "opted_in"
    }

    public init(optedIn: Bool) {
        self.optedIn = optedIn
    }
}
