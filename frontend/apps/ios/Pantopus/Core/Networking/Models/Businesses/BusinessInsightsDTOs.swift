//
//  BusinessInsightsDTOs.swift
//  Pantopus
//
//  Business Insights (Wave F, spec §4.4): `GET /api/businesses/:id/insights?period=7d|30d|90d` and
//  `GET /api/businesses/:id/local-potential`.
//
//  Every Wave F field is optional and read leniently. An older server, or `business_insights_v2` off, answers only
//  `period`, `days`, `views`, `followers` and `reviews`, and that shape decodes as before. A section the server could
//  not build in time comes back `null` and reads as nil, so one slow section never costs the screen.
//
//  The server owns the numbers: trends compare with the previous window of equal length and are `null` when that
//  window was empty (no pill is drawn), daily rows are zero-filled calendar days in the business's `timezone` rendered
//  as given, money is integer cents, `revenue` is absent without `finance.view`, and Local Potential is only ever the
//  server's banded words. `views`, `followers` and `reviews` keep their old integer `trend` for shipped apps (0 when
//  there is nothing to compare); Wave F reads their honest `trend_pct` instead.
//

import Foundation

// MARK: - Response

/// `GET /api/businesses/:businessId/insights` (route `backend/routes/businesses.js:4506`, Wave F
/// `backend/services/businessInsights/`).
public struct BusinessInsightsResponse: Decodable, Sendable, Hashable {
    public let period: String?
    public let days: Int?
    /// ISO-8601 time the server built these numbers.
    public let generatedAt: String?
    /// The IANA time zone the days are counted in (the business's own).
    public let timezone: String?
    /// The sections the server couldn't build this time (each is `null`).
    public let unavailable: [String]
    /// Present only in the Wave F shape (`business_insights_v2` on).
    public let capabilities: BusinessInsightsCapabilities?
    public let views: BusinessInsightsViewsDTO?
    public let followers: BusinessInsightsFollowersDTO?
    public let reviews: BusinessInsightsReviewsDTO?
    public let funnel: BusinessInsightsFunnelDTO?
    public let presence: BusinessInsightsPresenceDTO?
    public let services: BusinessInsightsServicesDTO?
    public let customers: BusinessInsightsCustomersDTO?
    /// Absent (nil) when the caller lacks `finance.view`, never $0.
    public let revenue: BusinessInsightsRevenueDTO?
    public let localPotential: BusinessLocalPotentialDTO?
    public let actionQueue: BusinessActionQueueDTO?

    /// The server answered with the Wave F payload: the upgraded Insights, CRM and Owner Home surfaces show.
    public var isWaveF: Bool {
        capabilities != nil
    }

    private enum CodingKeys: String, CodingKey {
        case period, days, capabilities, views, followers, reviews, funnel, presence, services, customers, revenue
        case timezone, unavailable
        case generatedAt = "generated_at"
        case localPotential = "local_potential"
        case actionQueue = "action_queue"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        period = container.lenient(String.self, forKey: .period)
        days = container.lenientCount(forKey: .days)
        generatedAt = container.lenient(String.self, forKey: .generatedAt)
        timezone = container.lenient(String.self, forKey: .timezone)
        unavailable = container.lossyList(String.self, forKey: .unavailable)
        capabilities = container.lenient(BusinessInsightsCapabilities.self, forKey: .capabilities)
        views = container.lenient(BusinessInsightsViewsDTO.self, forKey: .views)
        followers = container.lenient(BusinessInsightsFollowersDTO.self, forKey: .followers)
        reviews = container.lenient(BusinessInsightsReviewsDTO.self, forKey: .reviews)
        funnel = container.lenient(BusinessInsightsFunnelDTO.self, forKey: .funnel)
        presence = container.lenient(BusinessInsightsPresenceDTO.self, forKey: .presence)
        services = container.lenient(BusinessInsightsServicesDTO.self, forKey: .services)
        customers = container.lenient(BusinessInsightsCustomersDTO.self, forKey: .customers)
        revenue = container.lenient(BusinessInsightsRevenueDTO.self, forKey: .revenue)
        localPotential = container.lenient(BusinessLocalPotentialDTO.self, forKey: .localPotential)
        actionQueue = container.lenient(BusinessActionQueueDTO.self, forKey: .actionQueue)
    }
}

/// What the caller may see and which features are on for the business.
public struct BusinessInsightsCapabilities: Decodable, Sendable, Hashable {
    public let canViewFinance: Bool
    public let businessMapOn: Bool
    public let businessMomentsOn: Bool
    public let businessPulseRepliesOn: Bool
    public let publicSchedulingOn: Bool
    public let mailCampaignsOn: Bool

    private enum CodingKeys: String, CodingKey {
        case canViewFinance = "can_view_finance"
        case businessMapOn = "business_map_on"
        case businessMomentsOn = "business_moments_on"
        case businessPulseRepliesOn = "business_pulse_replies_on"
        case publicSchedulingOn = "public_scheduling_on"
        case mailCampaignsOn = "mail_campaigns_on"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        canViewFinance = container.lenient(Bool.self, forKey: .canViewFinance) ?? false
        businessMapOn = container.lenient(Bool.self, forKey: .businessMapOn) ?? false
        businessMomentsOn = container.lenient(Bool.self, forKey: .businessMomentsOn) ?? false
        businessPulseRepliesOn = container.lenient(Bool.self, forKey: .businessPulseRepliesOn) ?? false
        publicSchedulingOn = container.lenient(Bool.self, forKey: .publicSchedulingOn) ?? false
        mailCampaignsOn = container.lenient(Bool.self, forKey: .mailCampaignsOn) ?? false
    }
}

// MARK: - Views, followers, reviews (the original shape)

/// One zero-filled calendar day (`YYYY-MM-DD`, the server's documented timezone).
public struct BusinessInsightsDayDTO: Decodable, Sendable, Hashable {
    public let date: String
    public let count: Int

    private enum CodingKeys: String, CodingKey { case date, count }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        date = try container.decode(String.self, forKey: .date)
        count = container.lenientCount(forKey: .count) ?? 0
    }
}

/// Where page views came from, with the server's label.
public struct BusinessInsightsSourceDTO: Decodable, Sendable, Hashable {
    public let source: String
    public let label: String?
    public let count: Int

    private enum CodingKeys: String, CodingKey { case source, label, count }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        source = container.lenient(String.self, forKey: .source) ?? "direct_link"
        label = container.lenient(String.self, forKey: .label)
        count = container.lenientCount(forKey: .count) ?? 0
    }
}

/// `views` — page views in the window, the trend, the daily series and the sources.
public struct BusinessInsightsViewsDTO: Decodable, Sendable, Hashable {
    public let total: Int
    /// The old integer trend shipped apps read (an older server's says +100% after an empty window).
    public let legacyTrend: Int?
    /// Percent change against the previous window; nil when that window was empty (Wave F).
    public let trendPct: Int?
    public let byDay: [BusinessInsightsDayDTO]
    public let bySource: [BusinessInsightsSourceDTO]

    private enum CodingKeys: String, CodingKey {
        case total
        case legacyTrend = "trend"
        case trendPct = "trend_pct"
        case byDay = "by_day"
        case bySource = "by_source"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        total = container.lenientCount(forKey: .total) ?? 0
        legacyTrend = container.lenientCount(forKey: .legacyTrend)
        trendPct = container.lenientCount(forKey: .trendPct)
        byDay = container.lossyList(BusinessInsightsDayDTO.self, forKey: .byDay)
        bySource = container.lossyList(BusinessInsightsSourceDTO.self, forKey: .bySource)
    }
}

/// `followers` — the all-time total, new in the window, and the trend of new followers.
public struct BusinessInsightsFollowersDTO: Decodable, Sendable, Hashable {
    public let total: Int
    public let new: Int
    public let legacyTrend: Int?
    public let trendPct: Int?

    private enum CodingKeys: String, CodingKey {
        case total, new
        case legacyTrend = "trend"
        case trendPct = "trend_pct"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        total = container.lenientCount(forKey: .total) ?? 0
        new = container.lenientCount(forKey: .new) ?? 0
        legacyTrend = container.lenientCount(forKey: .legacyTrend)
        trendPct = container.lenientCount(forKey: .trendPct)
    }
}

/// `reviews` — reviews in the window, the trend, the window's average, and (Wave F) the all-time count and how many
/// still wait for a reply.
public struct BusinessInsightsReviewsDTO: Decodable, Sendable, Hashable {
    public let count: Int
    public let legacyTrend: Int?
    public let trendPct: Int?
    public let averageRating: Double?
    public let totalCount: Int?
    public let unrepliedCount: Int?

    private enum CodingKeys: String, CodingKey {
        case count
        case legacyTrend = "trend"
        case trendPct = "trend_pct"
        case averageRating = "average_rating"
        case totalCount = "total_count"
        case unrepliedCount = "unreplied_count"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        count = container.lenientCount(forKey: .count) ?? 0
        legacyTrend = container.lenientCount(forKey: .legacyTrend)
        trendPct = container.lenientCount(forKey: .trendPct)
        averageRating = container.lenient(Double.self, forKey: .averageRating)
        totalCount = container.lenientCount(forKey: .totalCount)
        unrepliedCount = container.lenientCount(forKey: .unrepliedCount)
    }
}

// MARK: - Funnel

/// `funnel` — three independent counts (never a nested funnel): map card opens, page views and action taps.
public struct BusinessInsightsFunnelDTO: Decodable, Sendable, Hashable {
    public let mapCardOpens: Int?
    public let profileViews: Int?
    public let actionTaps: ActionTaps?

    public struct ActionTaps: Decodable, Sendable, Hashable {
        public let total: Int
        public let trend: Int?
        public let call: Int
        public let directions: Int
        public let website: Int
        public let message: Int
        public let quote: Int
        public let book: Int

        private enum CodingKeys: String, CodingKey {
            case total, trend, call, directions, website, message, quote, book
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            total = container.lenientCount(forKey: .total) ?? 0
            trend = container.lenientCount(forKey: .trend)
            call = container.lenientCount(forKey: .call) ?? 0
            directions = container.lenientCount(forKey: .directions) ?? 0
            website = container.lenientCount(forKey: .website) ?? 0
            message = container.lenientCount(forKey: .message) ?? 0
            quote = container.lenientCount(forKey: .quote) ?? 0
            book = container.lenientCount(forKey: .book) ?? 0
        }
    }

    private enum CodingKeys: String, CodingKey {
        case mapCardOpens = "map_card_opens"
        case profileViews = "profile_views"
        case actionTaps = "action_taps"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        mapCardOpens = container.lenientCount(forKey: .mapCardOpens)
        profileViews = container.lenientCount(forKey: .profileViews)
        actionTaps = container.lenient(ActionTaps.self, forKey: .actionTaps)
    }
}

// MARK: - Presence (Moments and Pulse replies, Wave B)

public struct BusinessInsightsPresenceDTO: Decodable, Sendable, Hashable {
    public let moments: Moments?
    public let pulseReplies: PulseReplies?

    public struct Moments: Decodable, Sendable, Hashable {
        public let postedCount: Int
        public let liveNowCount: Int
        public let totalViews: Int
        public let actionTaps: Int
        public let topMoment: TopMoment?

        private enum CodingKeys: String, CodingKey {
            case postedCount = "posted_count"
            case liveNowCount = "live_now_count"
            case totalViews = "total_views"
            case actionTaps = "action_taps"
            case topMoment = "top_moment"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            postedCount = container.lenientCount(forKey: .postedCount) ?? 0
            liveNowCount = container.lenientCount(forKey: .liveNowCount) ?? 0
            totalViews = container.lenientCount(forKey: .totalViews) ?? 0
            actionTaps = container.lenientCount(forKey: .actionTaps) ?? 0
            topMoment = container.lenient(TopMoment.self, forKey: .topMoment)
        }
    }

    public struct TopMoment: Decodable, Sendable, Hashable {
        public let id: String?
        public let caption: String?
        public let views: Int
        public let actionTaps: Int
        public let actionLabel: String?
        public let expiresAt: String?

        private enum CodingKeys: String, CodingKey {
            case id, caption, views
            case actionTaps = "action_taps"
            case actionLabel = "action_label"
            case expiresAt = "expires_at"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = container.lenient(String.self, forKey: .id)
            caption = container.lenient(String.self, forKey: .caption)
            views = container.lenientCount(forKey: .views) ?? 0
            actionTaps = container.lenientCount(forKey: .actionTaps) ?? 0
            actionLabel = container.lenient(String.self, forKey: .actionLabel)
            expiresAt = container.lenient(String.self, forKey: .expiresAt)
        }
    }

    public struct PulseReplies: Decodable, Sendable, Hashable {
        public let repliesSent: Int
        public let helpfulCount: Int
        public let unsolicitedQuota: Quota?
        public let matchedAsksOpen: Int

        private enum CodingKeys: String, CodingKey {
            case repliesSent = "replies_sent"
            case helpfulCount = "helpful_count"
            case unsolicitedQuota = "unsolicited_quota"
            case matchedAsksOpen = "matched_asks_open"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            repliesSent = container.lenientCount(forKey: .repliesSent) ?? 0
            helpfulCount = container.lenientCount(forKey: .helpfulCount) ?? 0
            unsolicitedQuota = container.lenient(Quota.self, forKey: .unsolicitedQuota)
            matchedAsksOpen = container.lenientCount(forKey: .matchedAsksOpen) ?? 0
        }
    }

    /// The weekly allowance of replies to asks that didn't name the business.
    public struct Quota: Decodable, Sendable, Hashable {
        public let used: Int
        public let limit: Int
        public let remaining: Int

        private enum CodingKeys: String, CodingKey { case used, limit, remaining }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            used = container.lenientCount(forKey: .used) ?? 0
            limit = container.lenientCount(forKey: .limit) ?? 0
            remaining = container.lenientCount(forKey: .remaining) ?? max(0, limit - used)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case moments
        case pulseReplies = "pulse_replies"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        moments = container.lenient(Moments.self, forKey: .moments)
        pulseReplies = container.lenient(PulseReplies.self, forKey: .pulseReplies)
    }
}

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

    private enum CodingKeys: String, CodingKey {
        case quoteRequests = "quote_requests"
        case quotesSent = "quotes_sent"
        case quotesAccepted = "quotes_accepted"
        case quoteAcceptanceRate = "quote_acceptance_rate"
        case medianResponseMinutes = "median_response_minutes"
        case bookingsCompleted = "bookings_completed"
        case bookingsCancelled = "bookings_cancelled"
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
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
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

    private enum CodingKeys: String, CodingKey {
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
