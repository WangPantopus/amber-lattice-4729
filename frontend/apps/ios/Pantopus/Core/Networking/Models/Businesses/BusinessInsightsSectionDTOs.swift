//
//  BusinessInsightsSectionDTOs.swift
//  Pantopus
//
//  Business Insights' later sections (Wave F, spec §4.4): quotes and bookings, customers and retention, revenue
//  (`finance.view` only), local verified-home potential, the action queue, and the public-event names. Read leniently,
//  as `BusinessInsightsDTOs.swift` says.
//

import Foundation

// MARK: - Services (quotes and bookings, Wave C)

public struct BusinessInsightsServicesDTO: Decodable, Sendable, Hashable {
    public let quoteRequests: Int
    public let quotesSent: Int
    public let quotesAccepted: Int
    /// The server's whole percent of sent quotes accepted; nil when none were sent.
    public let quoteAcceptanceRate: Int?
    public let medianResponseMinutes: Int?
    public let bookingsCompleted: Int
    public let bookingsCancelled: Int
    /// Storefront orders picked up (Wave D).
    public let ordersCompleted: Int
    /// The server's whole percent of orders accepted; nil when none came.
    public let orderAcceptanceRate: Int?

    /// The storefront took orders in these days.
    public var hasOrders: Bool {
        ordersCompleted > 0 || orderAcceptanceRate != nil
    }

    private enum CodingKeys: String, CodingKey {
        case quoteRequests = "quote_requests"
        case quotesSent = "quotes_sent"
        case quotesAccepted = "quotes_accepted"
        case quoteAcceptanceRate = "quote_acceptance_rate"
        case medianResponseMinutes = "median_response_minutes"
        case bookingsCompleted = "bookings_completed"
        case bookingsCancelled = "bookings_cancelled"
        case ordersCompleted = "orders_completed"
        case orderAcceptanceRate = "order_acceptance_rate"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        quoteRequests = container.lenientCount(forKey: .quoteRequests) ?? 0
        quotesSent = container.lenientCount(forKey: .quotesSent) ?? 0
        quotesAccepted = container.lenientCount(forKey: .quotesAccepted) ?? 0
        quoteAcceptanceRate = container.lenientCount(forKey: .quoteAcceptanceRate)
        medianResponseMinutes = container.lenientCount(forKey: .medianResponseMinutes)
        bookingsCompleted = container.lenientCount(forKey: .bookingsCompleted) ?? 0
        bookingsCancelled = container.lenientCount(forKey: .bookingsCancelled) ?? 0
        ordersCompleted = container.lenientCount(forKey: .ordersCompleted) ?? 0
        orderAcceptanceRate = container.lenientCount(forKey: .orderAcceptanceRate)
    }
}

// MARK: - Customers and retention

/// `customers` — `total` is all-time; `new_in_period` and `trend` belong to the window; `repeat_rate` is the
/// server's whole percent of paying customers who paid more than once (`repeat_customers ÷ paid_customers`).
public struct BusinessInsightsCustomersDTO: Decodable, Sendable, Hashable {
    public let total: Int
    public let newInPeriod: Int
    public let trend: Int?
    public let paidCustomers: Int
    public let repeatCustomers: Int
    public let repeatRate: Int?
    public let bySource: BySource?

    public struct BySource: Decodable, Sendable, Hashable {
        public let pantopus: Int
        public let own: Int

        private enum CodingKeys: String, CodingKey { case pantopus, own }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            pantopus = container.lenientCount(forKey: .pantopus) ?? 0
            own = container.lenientCount(forKey: .own) ?? 0
        }
    }

    private enum CodingKeys: String, CodingKey {
        case total, trend
        case newInPeriod = "new_in_period"
        case paidCustomers = "paid_customers"
        case repeatCustomers = "repeat_customers"
        case repeatRate = "repeat_rate"
        case bySource = "by_source"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        total = container.lenientCount(forKey: .total) ?? 0
        newInPeriod = container.lenientCount(forKey: .newInPeriod) ?? 0
        trend = container.lenientCount(forKey: .trend)
        paidCustomers = container.lenientCount(forKey: .paidCustomers) ?? 0
        repeatCustomers = container.lenientCount(forKey: .repeatCustomers) ?? 0
        repeatRate = container.lenientCount(forKey: .repeatRate)
        bySource = container.lenient(BySource.self, forKey: .bySource)
    }
}

// MARK: - Revenue (finance.view only)

/// `revenue` — integer cents, reconciled with the Monthly Statement by the server.
public struct BusinessInsightsRevenueDTO: Decodable, Sendable, Hashable {
    public let grossCents: Int
    public let netCents: Int?
    public let refundedCents: Int?
    /// Pantopus's fee and card fees; `net_cents` = gross − refunded − fees (the statement's "Yours").
    public let feesCents: Int?
    public let tipsCents: Int?
    public let paidTransactions: Int?
    public let avgOrderCents: Int?
    public let trend: Int?
    public let byBasis: ByBasis?
    /// Everything customers paid, at pickup too; `salesCount` also counts the orders a gift card paid for. Nil from an older server.
    public let salesCents: Int?
    public let salesCount: Int?
    public let salesTrend: Int?

    public struct ByBasis: Decodable, Sendable, Hashable {
        public let pantopusCents: Int
        public let ownCents: Int

        private enum CodingKeys: String, CodingKey {
            case pantopusCents = "pantopus_cents"
            case ownCents = "own_cents"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            pantopusCents = container.lenientCount(forKey: .pantopusCents) ?? 0
            ownCents = container.lenientCount(forKey: .ownCents) ?? 0
        }
    }

    private enum CodingKeys: String, CodingKey {
        case trend
        case grossCents = "gross_cents"
        case netCents = "net_cents"
        case refundedCents = "refunded_cents"
        case feesCents = "fees_cents"
        case tipsCents = "tips_cents"
        case paidTransactions = "paid_transactions"
        case avgOrderCents = "avg_order_cents"
        case byBasis = "by_basis"
        case salesCents = "sales_cents"
        case salesCount = "sales_count"
        case salesTrend = "sales_trend"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        salesCents = container.lenientCount(forKey: .salesCents)
        salesCount = container.lenientCount(forKey: .salesCount)
        salesTrend = container.lenientCount(forKey: .salesTrend)
        // Without the gross there is no revenue figure to show: the whole block reads as absent.
        guard let gross = container.lenientCount(forKey: .grossCents) else {
            throw DecodingError.dataCorruptedError(forKey: .grossCents, in: container, debugDescription: "No gross")
        }
        grossCents = gross
        netCents = container.lenientCount(forKey: .netCents)
        refundedCents = container.lenientCount(forKey: .refundedCents)
        feesCents = container.lenientCount(forKey: .feesCents)
        tipsCents = container.lenientCount(forKey: .tipsCents)
        paidTransactions = container.lenientCount(forKey: .paidTransactions)
        avgOrderCents = container.lenientCount(forKey: .avgOrderCents)
        trend = container.lenientCount(forKey: .trend)
        byBasis = container.lenient(ByBasis.self, forKey: .byBasis)
    }
}

// MARK: - Local verified-home potential (k-anonymous bands)

/// `local_potential` — only the server's banded words are ever shown; `count_floor` is the band's floor and is never
/// printed as a count by the app.
public struct BusinessLocalPotentialDTO: Decodable, Sendable, Hashable {
    public let isHomeBased: Bool
    public let defaultRadiusMiles: Int?
    public let radii: [Radius]
    public let categoryDemand30d: Demand?
    public let mailCta: MailCTA?

    public struct Radius: Decodable, Sendable, Hashable, Identifiable {
        public let radiusMiles: Int
        /// `forming` · `ready`.
        public let tier: String?
        public let display: String

        public var id: Int {
            radiusMiles
        }

        private enum CodingKeys: String, CodingKey {
            case tier, display
            case radiusMiles = "radius_miles"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            guard let miles = container.lenientCount(forKey: .radiusMiles), let words = container.lenient(String.self, forKey: .display),
                  !words.isEmpty else {
                throw DecodingError.dataCorruptedError(forKey: .display, in: container, debugDescription: "No band")
            }
            radiusMiles = miles
            tier = container.lenient(String.self, forKey: .tier)
            display = words
        }
    }

    /// Asks in the business's categories nearby in the last 30 days, in the server's words.
    public struct Demand: Decodable, Sendable, Hashable {
        /// `none` · `few` · `active`.
        public let tier: String?
        public let display: String?

        private enum CodingKeys: String, CodingKey { case tier, display }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            tier = container.lenient(String.self, forKey: .tier)
            display = container.lenient(String.self, forKey: .display)
        }
    }

    /// The Wave E Digital Mailbox card; "Coming soon" while `available` is false.
    public struct MailCTA: Decodable, Sendable, Hashable {
        public let available: Bool
        public let headline: String?
        public let subcopy: String?

        private enum CodingKeys: String, CodingKey { case available, headline, subcopy }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            available = container.lenient(Bool.self, forKey: .available) ?? false
            headline = container.lenient(String.self, forKey: .headline)
            subcopy = container.lenient(String.self, forKey: .subcopy)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case radii
        case isHomeBased = "is_home_based"
        case defaultRadiusMiles = "default_radius_miles"
        case categoryDemand30d = "category_demand_30d"
        case mailCta = "mail_cta"
        case localPotential = "local_potential"
    }

    public init(from decoder: any Decoder) throws {
        var container = try decoder.container(keyedBy: CodingKeys.self)
        // `GET …/local-potential` may wrap the object; the insights payload embeds it bare.
        if let nested = try? container.nestedContainer(keyedBy: CodingKeys.self, forKey: .localPotential) {
            container = nested
        }
        isHomeBased = container.lenient(Bool.self, forKey: .isHomeBased) ?? false
        defaultRadiusMiles = container.lenientCount(forKey: .defaultRadiusMiles)
        radii = container.lossyList(Radius.self, forKey: .radii)
        categoryDemand30d = container.lenient(Demand.self, forKey: .categoryDemand30d)
        mailCta = container.lenient(MailCTA.self, forKey: .mailCta)
    }
}

// MARK: - Action queue

/// What waits for the team now; the Owner Home draws a pill only for a count above zero.
public struct BusinessActionQueueDTO: Decodable, Sendable, Hashable {
    public let unreadMessages: Int
    public let pendingQuotes: Int
    public let matchedPulseAsks: Int
    public let unrepliedReviews: Int
    public let liveMoments: Int
    /// Storefront orders waiting to be accepted (Wave D).
    public let pendingOrders: Int

    private enum CodingKeys: String, CodingKey {
        case pendingOrders = "pending_orders"
        case unreadMessages = "unread_messages"
        case pendingQuotes = "pending_quotes"
        case matchedPulseAsks = "matched_pulse_asks"
        case unrepliedReviews = "unreplied_reviews"
        case liveMoments = "live_moments"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        unreadMessages = container.lenientCount(forKey: .unreadMessages) ?? 0
        pendingQuotes = container.lenientCount(forKey: .pendingQuotes) ?? 0
        matchedPulseAsks = container.lenientCount(forKey: .matchedPulseAsks) ?? 0
        unrepliedReviews = container.lenientCount(forKey: .unrepliedReviews) ?? 0
        liveMoments = container.lenientCount(forKey: .liveMoments) ?? 0
        pendingOrders = container.lenientCount(forKey: .pendingOrders) ?? 0
    }
}

// MARK: - Public events (beacons)

/// A tap on a business's public surfaces, counted for its funnel (`POST …/public-events`, spec §4.1). The server
/// stores only the business, the event and the allowlisted source: never who tapped.
public enum BusinessPublicEvent: String, Sendable {
    case mapCardOpen = "map_card_open"
    case call = "cta_call"
    case directions = "cta_directions"
    case website = "cta_website"
    case message = "cta_message"
    case quote = "cta_quote"
    case book = "cta_book"
}

/// Where a business page or tap came from (spec §4.1 allowlists).
public enum BusinessPageSource: String, Sendable, Hashable {
    case businessMap = "business_map"
    case businessPage = "business_page"
    case businessMoment = "business_moment"
    case pulseReply = "pulse_reply"
    case search
    case mailCoupon = "mail_coupon"
    /// An opened Local Offer, and a customer note. For counting only: an order from either is the business's own page's.
    case mailOffer = "mail_offer"
    case mailNote = "mail_note"
    /// An item found in the app's own search (Phase C1).
    case globalSearch = "global_search"
    /// A link an AI assistant put together (Phase C1).
    case mcpAgent = "mcp_agent"
    /// A page opened from anywhere else (page views only).
    case directLink = "direct_link"
}

/// Body for `POST /api/businesses/:businessId/public-events`.
public struct BusinessPublicEventBody: Encodable, Sendable {
    public let event: String
    public let source: String
}

// MARK: - Lenient counts

extension KeyedDecodingContainer {
    /// A count at `key`: an integer, or a whole number sent as a decimal (`41.0`). Nil when it is missing, null, not a
    /// number or not whole, so a malformed count reads as absent instead of a made-up value.
    func lenientCount(forKey key: Key) -> Int? {
        if let value = try? decodeIfPresent(Int.self, forKey: key) { return value }
        guard let value = try? decodeIfPresent(Double.self, forKey: key), value.isFinite, value.rounded() == value,
              abs(value) < 1e15 else { return nil }
        return Int(value)
    }
}
