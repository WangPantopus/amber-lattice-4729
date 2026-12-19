//
//  BusinessInsightsViewModel.swift
//  Pantopus
//
//  Business Insights (Wave F, spec §5.2): `GET /api/businesses/:id/insights?period=` for the chosen window. Each
//  window's answer is kept, so switching back to one is instant (and read again quietly once it is over a minute
//  old, the server's own cache time). Pull to refresh reads past the server's cache (`refresh=1`) and keeps the page
//  on screen while it does. An answer for a window no longer chosen never lands. When the embedded Local Potential
//  section didn't make it in time, it is read on its own (`GET …/local-potential`).
//

import Foundation
import Logging
import Observation

public enum BusinessInsightsState: Sendable, Equatable {
    case loading
    case loaded(BusinessInsightsResponse)
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessInsightsViewModel {
    public private(set) var state: BusinessInsightsState = .loading
    public private(set) var period: BusinessInsightsPeriod
    /// A read of the window on screen failed while its last answer stayed: a quiet line says so.
    public private(set) var staleNote: String?
    /// Local Potential read on its own when the insights answer came without it.
    public private(set) var separateLocalPotential: BusinessLocalPotentialDTO?
    /// The Local Potential radius chosen; nil follows the server's default.
    public var radiusMiles: Int?

    public let businessId: String
    private let client: APIClient
    private let logger = Logger(label: "app.pantopus.ios.BusinessInsights")
    private var answers: [BusinessInsightsPeriod: (response: BusinessInsightsResponse, at: Date)] = [:]
    private var readNumber = 0
    private var localPotentialRead = false
    /// The server's insights cache lives a minute; a kept answer older than that is read again in the background.
    private static let freshFor: TimeInterval = 60

    public convenience init(
        businessId: String,
        period: BusinessInsightsPeriod = .week,
        seed: BusinessInsightsResponse? = nil
    ) {
        self.init(businessId: businessId, period: period, seed: seed, client: .shared)
    }

    /// `seed` is an answer the opener already holds for `period` (the Owner Home's 7-day read): it shows at once.
    init(
        businessId: String,
        period: BusinessInsightsPeriod,
        seed: BusinessInsightsResponse?,
        client: APIClient,
        now: Date = Date()
    ) {
        self.businessId = businessId
        self.period = period
        self.client = client
        if let seed, seed.isWaveF {
            answers[period] = (seed, now)
            state = .loaded(seed)
        }
    }

    /// The Local Potential to show: the insights answer's own, else the one read separately.
    public var localPotential: BusinessLocalPotentialDTO? {
        if case let .loaded(response) = state, let embedded = response.localPotential { return embedded }
        return separateLocalPotential
    }

    /// Entry: the kept answer shows at once; a missing or old one is read.
    public func load() async {
        await show(period, force: false)
    }

    /// The window switcher.
    public func select(_ next: BusinessInsightsPeriod) async {
        guard next != period else { return }
        period = next
        await show(next, force: false)
    }

    /// Pull to refresh: past the server's cache, the page stays while it reads.
    public func refresh() async {
        await read(period, bypassCache: true)
    }

    private func show(_ window: BusinessInsightsPeriod, force: Bool) async {
        if let kept = answers[window] {
            state = .loaded(kept.response)
            staleNote = nil
            guard force || Date().timeIntervalSince(kept.at) > Self.freshFor else {
                await readLocalPotentialIfMissing(kept.response)
                return
            }
        } else {
            state = .loading
            staleNote = nil
        }
        await read(window, bypassCache: false)
    }

    private func read(_ window: BusinessInsightsPeriod, bypassCache: Bool) async {
        readNumber &+= 1
        let number = readNumber
        do {
            let response: BusinessInsightsResponse = try await client.request(
                BusinessesEndpoints.insights(businessId: businessId, period: window.rawValue, refresh: bypassCache)
            )
            answers[window] = (response, Date())
            // Only the newest read for the window on screen lands; an older one is kept for its own window.
            guard number == readNumber, window == period else { return }
            state = .loaded(response)
            staleNote = nil
            await readLocalPotentialIfMissing(response)
        } catch {
            guard number == readNumber, window == period, !Task.isCancelled else { return }
            logger.warning("Insights read failed for \(window.rawValue): \(error)")
            if case .loaded = state {
                staleNote = "Couldn\u{2019}t refresh. Showing what was loaded last."
            } else {
                state = .error(message: Self.message(for: error))
            }
        }
    }

    /// The embedded section timed out (it came back `null`): read Local Potential on its own, once per screen.
    private func readLocalPotentialIfMissing(_ response: BusinessInsightsResponse) async {
        guard response.isWaveF, response.localPotential == nil, separateLocalPotential == nil, !localPotentialRead
        else { return }
        localPotentialRead = true
        separateLocalPotential = try? await client.request(
            BusinessInsightsEndpoints.localPotential(businessId: businessId),
            as: BusinessLocalPotentialDTO.self
        )
    }

    private static func message(for error: any Error) -> String {
        switch error as? APIError {
        case .forbidden: "You don\u{2019}t have access to this business\u{2019}s Insights."
        case .notFound: "Insights aren\u{2019}t available for this business."
        default: "Check your connection and try again."
        }
    }
}

// MARK: - Projections (pure; shared with the view)

extension BusinessInsightsResponse {
    /// Nothing has happened yet: no views, taps, customers, reviews, followers, quotes, Moments or money. A business
    /// with history that had a quiet week is not empty: its cards show their zeros.
    var hasNoActivity: Bool {
        // Only when the parts that would say otherwise answered: one that failed isn't "nothing" (as on Android).
        guard views != nil, funnel != nil, customers != nil, followers != nil, reviews != nil else { return false }
        return (views?.total ?? 0) == 0
            && (funnel?.actionTaps?.total ?? 0) == 0
            && (funnel?.mapCardOpens ?? 0) == 0
            && (customers?.total ?? 0) == 0
            && (reviews?.count ?? 0) == 0 && (reviews?.totalCount ?? 0) == 0
            && (followers?.total ?? 0) == 0
            && (services?.quoteRequests ?? 0) == 0 && (services?.bookingsCompleted ?? 0) == 0
            && services?.hasOrders != true
            && (presence?.moments?.postedCount ?? 0) == 0
            && (presence?.pulseReplies?.repliesSent ?? 0) == 0
            && (revenue?.grossCents ?? 0) == 0
    }

    /// The revenue to show: only with `finance.view`, and only when the server sent it.
    var visibleRevenue: BusinessInsightsRevenueDTO? {
        guard capabilities?.canViewFinance == true else { return nil }
        return revenue
    }
}

extension BusinessLocalPotentialDTO {
    /// The radius on screen: the one chosen when the server offers it, else the server's default, else the first.
    func radius(chosen: Int?) -> Radius? {
        if let chosen, let match = radii.first(where: { $0.radiusMiles == chosen }) { return match }
        if let preferred = defaultRadiusMiles, let match = radii.first(where: { $0.radiusMiles == preferred }) {
            return match
        }
        return radii.first
    }
}
