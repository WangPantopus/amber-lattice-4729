//
//  MailOfferSettingsDTOs.swift
//  Pantopus
//
//  Local Offers (Wave E): the household's offer settings, paying at the business's counter with a coupon, and the
//  Earn summary. Routes: `backend/routes/homeMailPreferences.js`, `backend/routes/payLinks.js`,
//  `backend/routes/businessMoney.js`, `backend/routes/mailboxEarn.js`.
//

import Foundation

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
    /// The fixed list `preferred_categories` is chosen from, in the order to show it; empty from an older server.
    public let categoryOptions: [CategoryOption]

    public struct CategoryOption: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String

        public var id: String {
            key
        }
    }

    private enum CodingKeys: String, CodingKey {
        case preferences
        case canEdit = "can_edit"
        case categoryOptions = "category_options"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        preferences = try c.decode(HomeMailPreferencesDTO.self, forKey: .preferences)
        canEdit = try (c.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? false
        categoryOptions = (try? c.decodeIfPresent([CategoryOption].self, forKey: .categoryOptions)) ?? []
    }
}

/// `PATCH /api/homes/:homeId/mail-preferences` body: only what changed.
public struct HomeMailPreferencesPatch: Encodable, Sendable {
    public var allowLocalOffers: Bool?
    public var maxOffersPerWeek: Int?
    public var blockedBusinessIds: [String]?
    public var preferredCategories: [String]?

    private enum CodingKeys: String, CodingKey {
        case preferredCategories = "preferred_categories"
        case allowLocalOffers = "allow_local_offers"
        case maxOffersPerWeek = "max_offers_per_week"
        case blockedBusinessIds = "blocked_business_ids"
    }

    public init(
        allowLocalOffers: Bool? = nil,
        maxOffersPerWeek: Int? = nil,
        blockedBusinessIds: [String]? = nil,
        preferredCategories: [String]? = nil
    ) {
        self.allowLocalOffers = allowLocalOffers
        self.maxOffersPerWeek = maxOffersPerWeek
        self.blockedBusinessIds = blockedBusinessIds
        self.preferredCategories = preferredCategories
    }
}

// MARK: - Paying with the coupon (the business's counter)

/// `GET /api/pay-links/b/:username`: the business's counter and whether it takes payments here now.
public struct CounterPageResponse: Decodable, Sendable, Hashable {
    public let business: Business?
    public let open: Bool
    public let minCents: Int
    public let maxCents: Int

    public struct Business: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
        public let username: String?
    }

    private enum CodingKeys: String, CodingKey {
        case open, business
        case minCents = "min_cents"
        case maxCents = "max_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        business = c.lenient(Business.self, forKey: .business)
        open = try (c.decodeIfPresent(Bool.self, forKey: .open)) ?? false
        minCents = try (c.decodeIfPresent(Int.self, forKey: .minCents)) ?? 100
        maxCents = try (c.decodeIfPresent(Int.self, forKey: .maxCents)) ?? 500_000
    }
}

/// `POST /api/businesses/:businessId/counter-pay/quote` and `…/counter-pay` body.
public struct CounterPayRequest: Encodable, Sendable {
    public let amountCents: Int
    public let tipCents: Int
    /// "What's it for?", on the payment the business sees.
    public let memo: String?
    public let expectedTotalCents: Int?
    public let clientRequestId: String?
    public let offerRedemptionId: String?

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
        case tipCents = "tip_cents"
        case memo
        case expectedTotalCents = "expected_total_cents"
        case clientRequestId = "client_request_id"
        case offerRedemptionId = "offer_redemption_id"
    }

    public init(
        amountCents: Int,
        tipCents: Int = 0,
        memo: String? = nil,
        expectedTotalCents: Int? = nil,
        clientRequestId: String? = nil,
        offerRedemptionId: String?
    ) {
        self.amountCents = amountCents
        self.tipCents = tipCents
        self.memo = memo?.isEmpty == true ? nil : memo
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

/// `POST /api/mailbox/v2/offers/:deliveryId/preview` body: the price the coupon would come off, and the service that is
/// booked with it.
public struct OfferPreviewRequest: Encodable, Sendable {
    public let subtotalCents: Int
    public let pageSlug: String
    public let eventTypeSlug: String

    private enum CodingKeys: String, CodingKey {
        case subtotalCents = "subtotal_cents"
        case pageSlug = "page_slug"
        case eventTypeSlug = "event_type_slug"
    }

    public init(subtotalCents: Int, pageSlug: String, eventTypeSlug: String) {
        self.subtotalCents = subtotalCents
        self.pageSlug = pageSlug
        self.eventTypeSlug = eventTypeSlug
    }
}

/// What the home's clipped coupon takes off a service's price, for a checkout with no quote of its own (a booking).
public struct OfferPreviewResponse: Decodable, Sendable, Hashable {
    /// Sent as `offer_redemption_id` with the booking.
    public let offerRedemptionId: String
    public let label: String
    public let discountText: String
    public let netCents: Int
    /// What that booking charges and gives back with the coupon on it; missing when the server can't say.
    public let booking: Booking?

    private enum CodingKeys: String, CodingKey {
        case offerRedemptionId = "offer_redemption_id"
        case label
        case discountText = "discount_text"
        case netCents = "net_cents"
        case booking
    }

    public struct Booking: Decodable, Sendable, Hashable {
        public let payNowCents: Int?
        public let payNowText: String?
        /// What is left to pay after a deposit; nil when it is all paid now.
        public let balanceText: String?
        public let refundText: String?

        private enum CodingKeys: String, CodingKey {
            case payNowCents = "pay_now_cents"
            case payNowText = "pay_now_text"
            case balanceText = "balance_text"
            case refundText = "refund_text"
        }
    }
}
