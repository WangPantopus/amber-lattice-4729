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

    /// The shelf once this piece is taken off it.
    func without(_ deliveryId: String) -> LocalOffersShelfDTO {
        let left = items.filter { $0.deliveryId != deliveryId }
        return LocalOffersShelfDTO(count: left.count, unreadCount: left.filter(\.unread).count, items: left, homes: homes)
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
    /// What the verification is; nil for a business Pantopus has not verified (or an older server).
    public let verification: LocalOfferVerificationDTO?
    /// The page's average stars; nil until it has a review.
    public let rating: Double?
    public let reviewCount: Int

    private enum CodingKeys: String, CodingKey {
        case id, name, username, initials, verified, verification, rating
        case logoUrl = "logo_url"
        case reviewCount = "review_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try (c.decodeIfPresent(String.self, forKey: .name)) ?? "A business"
        username = try c.decodeIfPresent(String.self, forKey: .username)
        logoUrl = try c.decodeIfPresent(String.self, forKey: .logoUrl)
        initials = try c.decodeIfPresent(String.self, forKey: .initials)
        verified = try (c.decodeIfPresent(Bool.self, forKey: .verified)) ?? false
        verification = try? c.decodeIfPresent(LocalOfferVerificationDTO.self, forKey: .verification)
        rating = try? c.decodeIfPresent(Double.self, forKey: .rating)
        reviewCount = (try? c.decodeIfPresent(Int.self, forKey: .reviewCount)) ?? 0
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
    public let heroImageUrl: String?
    /// "Open · closes 6 PM"; nil when the location lists no hours.
    public let hours: LocalOfferHoursDTO?
    /// Whether a verified read of this piece can still pay this reader, and how much (tier E3). Nil from an older
    /// server: then no reward is promised.
    public let earn: LocalOfferEarnDTO?

    public var id: String {
        deliveryId
    }

    private enum CodingKeys: String, CodingKey {
        case kind, format, status, unread, business, headline, subline, clipped, hours, earn
        case heroImageUrl = "hero_image_url"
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
        heroImageUrl = try? c.decodeIfPresent(String.self, forKey: .heroImageUrl)
        hours = try? c.decodeIfPresent(LocalOfferHoursDTO.self, forKey: .hours)
        earn = try? c.decodeIfPresent(LocalOfferEarnDTO.self, forKey: .earn)
    }
}

/// What a business's verification is, in the server's words.
public struct LocalOfferVerificationDTO: Decodable, Sendable, Hashable {
    /// "Verified business".
    public let label: String
    /// The ticket's one line: "Verified business · State license on file", or the label alone.
    public let text: String
}

/// Where the campaign's business location is, as its public page shows it.
public struct LocalOfferPlaceDTO: Decodable, Sendable, Hashable {
    public let label: String?
    /// Street address; nil for a home-based business that keeps its address private.
    public let address: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    public let latitude: Double?
    public let longitude: Double?
    /// True when the point is only near the business: Directions go by name, never by the point.
    public let approximate: Bool

    private enum CodingKeys: String, CodingKey {
        case label, address, city, state, zipcode, latitude, longitude, approximate
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = try? c.decodeIfPresent(String.self, forKey: .label)
        address = try? c.decodeIfPresent(String.self, forKey: .address)
        city = try? c.decodeIfPresent(String.self, forKey: .city)
        state = try? c.decodeIfPresent(String.self, forKey: .state)
        zipcode = try? c.decodeIfPresent(String.self, forKey: .zipcode)
        latitude = try? c.decodeIfPresent(Double.self, forKey: .latitude)
        longitude = try? c.decodeIfPresent(Double.self, forKey: .longitude)
        // Unsaid is treated as approximate: a point is used for Directions only when the server says it is exact.
        approximate = (try? c.decodeIfPresent(Bool.self, forKey: .approximate)) ?? true
    }

    /// "12 Juniper St, Junipertown, NV 89995"; nil when nothing is public.
    public var addressLine: String? {
        let region = [state, zipcode].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        let parts = [address, city, region].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

/// From the location's weekly hours.
public struct LocalOfferHoursDTO: Decodable, Sendable, Hashable {
    public let openNow: Bool?
    public let openLine: String?

    private enum CodingKeys: String, CodingKey {
        case openNow = "open_now"
        case openLine = "open_line"
    }
}

/// Whether a verified read can still pay this reader (tier E3).
public struct LocalOfferEarnDTO: Decodable, Sendable, Hashable {
    public let eligible: Bool
    public let rewardCents: Int

    private enum CodingKeys: String, CodingKey {
        case eligible
        case rewardCents = "reward_cents"
    }
}

/// What "Order on Pantopus" opens: the counter (`business_page`), or a service booked and paid online
/// (`catalog_item`, `event_type`).
public struct LocalOfferOrderTargetDTO: Decodable, Sendable, Hashable {
    public let kind: String?
    public let id: String?
    public let label: String?
    /// The web address of the checkout, for a target the app has no checkout of its own for.
    public let url: String?
    /// The counter's business username.
    public let username: String?
    public let available: Bool?
    public let priceCents: Int?
    public let booking: Booking?
    /// The business's storefront, and the item to open it at (Wave D); nil for any other checkout.
    public let storefront: Storefront?

    public struct Storefront: Decodable, Sendable, Hashable {
        public let businessId: String
        public let username: String?
        public let itemId: String?

        private enum CodingKeys: String, CodingKey {
            case username
            case businessId = "business_id"
            case itemId = "item_id"
        }
    }

    public struct Booking: Decodable, Sendable, Hashable {
        public let pageSlug: String
        public let eventTypeSlug: String
        public let priceCents: Int?

        private enum CodingKeys: String, CodingKey {
            case pageSlug = "page_slug"
            case eventTypeSlug = "event_type_slug"
            case priceCents = "price_cents"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case kind, id, label, url, username, available, booking, storefront
        case priceCents = "price_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        id = try? c.decodeIfPresent(String.self, forKey: .id)
        label = try? c.decodeIfPresent(String.self, forKey: .label)
        url = try? c.decodeIfPresent(String.self, forKey: .url)
        username = try? c.decodeIfPresent(String.self, forKey: .username)
        available = try? c.decodeIfPresent(Bool.self, forKey: .available)
        priceCents = try? c.decodeIfPresent(Int.self, forKey: .priceCents)
        booking = try? c.decodeIfPresent(Booking.self, forKey: .booking)
        storefront = c.lenient(Storefront.self, forKey: .storefront)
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
    public let orderTarget: LocalOfferOrderTargetDTO?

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
        orderTarget = try? c.decodeIfPresent(LocalOfferOrderTargetDTO.self, forKey: .orderTarget)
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
    /// Names the hold as it stands, for "Cancel that checkout" to cancel that one only.
    public let reservationVersion: String?
    public let redeemedAt: String?
    public let discountAppliedCents: Int?
    public let orderTotalCents: Int?
    /// `online` or `in_store`, once redeemed.
    public let place: String?

    private enum CodingKeys: String, CodingKey {
        case id, status
        case reservedUntil = "reserved_until"
        case reservationVersion = "reservation_version"
        case redeemedAt = "redeemed_at"
        case discountAppliedCents = "discount_applied_cents"
        case orderTotalCents = "order_total_cents"
        case place = "where"
    }

    public var isRedeemed: Bool {
        status == "redeemed"
    }

    /// A checkout, or an order that waits for its answer, has it: it can't be ordered with or shown meanwhile.
    public var isHeld: Bool {
        status == "reserved"
    }

    /// The home has it to use: nobody holds it, and it wasn't used and didn't run out.
    public var isReady: Bool {
        status == "clipped"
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
    /// The Home it came to; nil for a note addressed to the person.
    public let homeId: String?
    /// Where the business is, as its public page shows it; nil when it has no published location.
    public let place: LocalOfferPlaceDTO?
    /// From that Home to the business; nil for a note.
    public let distanceMiles: Double?
    public let hours: LocalOfferHoursDTO?
    /// "Why am I seeing this?"; nil on a server that doesn't say.
    public let why: OfferWhyDTO?
    /// What this home said about it, and what it may say.
    public let feedback: String?
    public let feedbackChoices: [OfferSayDTO]

    public var id: String {
        deliveryId
    }

    private enum CodingKeys: String, CodingKey {
        case status, business, creative, redemption, place, hours, why, feedback
        case feedbackChoices = "feedback_choices"
        case homeId = "home_id"
        case distanceMiles = "distance_miles"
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
        homeId = try? c.decodeIfPresent(String.self, forKey: .homeId)
        place = try? c.decodeIfPresent(LocalOfferPlaceDTO.self, forKey: .place)
        distanceMiles = try? c.decodeIfPresent(Double.self, forKey: .distanceMiles)
        hours = try? c.decodeIfPresent(LocalOfferHoursDTO.self, forKey: .hours)
        why = try? c.decodeIfPresent(OfferWhyDTO.self, forKey: .why)
        feedback = try? c.decodeIfPresent(String.self, forKey: .feedback)
        feedbackChoices = (try? c.decodeIfPresent([OfferSayDTO].self, forKey: .feedbackChoices)) ?? []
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

/// A coupon saved to the Vault, or the receipt of an order paid with one (`local_offer` on a mailbox row): the row is
/// called `label` ("Coupon", "Receipt") and `deliveryId` opens the live offer.
public struct MailLocalOfferRef: Decodable, Sendable, Hashable {
    public let kind: String
    public let label: String
    public let deliveryId: String

    private enum CodingKeys: String, CodingKey {
        case kind, label
        case deliveryId = "delivery_id"
    }
}
