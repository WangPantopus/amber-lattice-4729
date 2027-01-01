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
    /// What Insights draws, written once for every app; nil from an older server.
    public let page: BusinessInsightsPageDTO?

    /// The server answered with the Wave F payload: the upgraded Insights, CRM and Owner Home surfaces show.
    public var isWaveF: Bool {
        capabilities != nil
    }

    private enum CodingKeys: String, CodingKey {
        case period, days, capabilities, views, followers, reviews, funnel, presence, services, customers, revenue
        case timezone, unavailable, page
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
        page = container.lenient(BusinessInsightsPageDTO.self, forKey: .page)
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
    /// The rating the public page shows (all-time); nil with no reviews.
    public let averageRatingAllTime: Double?
    public let totalCount: Int?
    public let unrepliedCount: Int?

    private enum CodingKeys: String, CodingKey {
        case count
        case legacyTrend = "trend"
        case trendPct = "trend_pct"
        case averageRating = "average_rating"
        case averageRatingAllTime = "average_rating_all_time"
        case totalCount = "total_count"
        case unrepliedCount = "unreplied_count"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        count = container.lenientCount(forKey: .count) ?? 0
        legacyTrend = container.lenientCount(forKey: .legacyTrend)
        trendPct = container.lenientCount(forKey: .trendPct)
        averageRating = container.lenient(Double.self, forKey: .averageRating)
        averageRatingAllTime = container.lenient(Double.self, forKey: .averageRatingAllTime)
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
