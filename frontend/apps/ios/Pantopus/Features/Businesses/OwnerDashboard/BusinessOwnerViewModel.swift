//
//  BusinessOwnerViewModel.swift
//  Pantopus
//
//  A10.7 / P1-C — View-model for the single-business owner dashboard. The
//  owner-scoped data is now live:
//    · the shared public render (`publicProfile`) is built by reusing
//      `BusinessProfileViewModel` so the owner frame and "preview as neighbor"
//      describe exactly one business (no projection duplication);
//    · live status + edit recency + the profile-strength checklist come from
//      `GET /:businessId/dashboard`;
//    · the "This week" tiles come from `GET /:businessId/insights?period=7d`
//      (Wave F: live Views · Actions · Customers with real trend pills, the
//      action queue, and the answer Business Insights opens with);
//    · the reply composer reads `GET /:businessId/reviews` and commits via
//      `POST /:businessId/reviews/:reviewId/respond` (optimistic + rollback).
//
//  The `BusinessOwnerSampleData` fixture is retained as the preview / snapshot
//  seam — inject `content:` for `#Preview` and tests to skip the network.
//

import Foundation
import Logging
import Observation

/// View-model for the owner dashboard.
@MainActor
@Observable
public final class BusinessOwnerViewModel {
    /// Render state.
    public private(set) var state: BusinessOwnerState = .loading
    /// Transient confirmation / error copy for the founding-offer claim and
    /// review replies. RN raises an `Alert`; native surfaces the same strings
    /// in a toast.
    public var toast: String?
    /// `GET /api/businesses/:id/money` said `can_view`: the "Money" row shows.
    /// Kept through a failed re-read; a refusal hides it.
    public private(set) var canViewMoney = false
    /// What founding gives, in the server's words (`fee_rule.founding_text`); nil says nothing about money.
    public private(set) var foundingMoneyText: String?

    private let businessId: String
    private let injectedContent: BusinessOwnerContent?
    private let client: APIClient
    private let defaults: UserDefaults
    private let logger = Logger(label: "app.pantopus.ios.BusinessOwner")
    private var readGeneration = 0
    /// The public page behind `publicProfile`. It lives as long as the dashboard, so a refresh keeps the reviews it
    /// already has until their new read answers.
    private let profile: BusinessProfileViewModel

    /// Per-business dismissal flag for the founding banner. Mirrors RN's
    /// `AsyncStorage` key `pantopus_founding_dismissed_<businessId>`
    /// (`src/app/businesses/[id]/index.tsx:109`).
    private var foundingDismissedKey: String {
        "business.foundingBanner.dismissed.\(businessId)"
    }

    private var isLoaded: Bool {
        if case .loaded = state { return true }
        return false
    }

    /// - Parameters:
    ///   - businessId: The owned business id.
    ///   - content: Pre-built content for previews / snapshots / tests. When
    ///     `nil` the view-model fetches live owner data.
    public convenience init(
        businessId: String,
        content: BusinessOwnerContent? = nil
    ) {
        self.init(businessId: businessId, client: .shared, content: content)
    }

    /// Designated initializer. `client` is injectable for tests, and this
    /// initializer stays internal because `APIClient` is module-internal.
    init(
        businessId: String,
        client: APIClient,
        content: BusinessOwnerContent? = nil,
        defaults: UserDefaults = .standard
    ) {
        self.businessId = businessId
        self.client = client
        self.defaults = defaults
        injectedContent = content
        profile = BusinessProfileViewModel(businessId: businessId, client: client, isPreview: true)
    }

    /// Entry and every return: the view's `.task` runs again each time the dashboard shows. Only the first load shows
    /// the placeholder. Back on a loaded dashboard, it stays as it was (Preview, the catalog or the inbox included)
    /// while every read runs again, so an edit saved meanwhile shows.
    public func load() async {
        if let injectedContent {
            state = .loaded(injectedContent)
            return
        }
        if !isLoaded { state = .loading }
        await fetch()
    }

    public func refresh() async {
        if let injectedContent {
            state = .loaded(injectedContent)
            return
        }
        await fetch()
    }

    /// Commit a review reply: optimistic local update, then `POST …/respond`.
    /// On failure the optimistic change is rolled back and a toast says the
    /// reply wasn't posted; the composer keeps the typed text for another try.
    /// Fire-and-forget so the view's non-async closure stays unchanged.
    public func submitReply(reviewId: String, text: String) {
        guard case let .loaded(content) = state else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let original = content.reviews.first { $0.id == reviewId }
        let generation = readGeneration

        // Optimistic update.
        state = .loaded(content.applyingReply(trimmed, to: reviewId))

        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await client.request(
                    BusinessesEndpoints.respondToReview(
                        businessId: businessId,
                        reviewId: reviewId,
                        response: trimmed
                    )
                )
                // A read that started meanwhile may have missed the reply.
                if generation != readGeneration, case .loaded = state { await refresh() }
            } catch {
                logger.warning("Review reply failed for \(reviewId): \(error)")
                // Undo only this reply, keeping sections that finished loading meanwhile. A newer
                // read already shows the server's reviews.
                if generation == readGeneration, case let .loaded(latest) = state {
                    state = .loaded(latest.withAdditionalContent(
                        reviews: latest.reviews.map { $0.id == reviewId ? original ?? $0 : $0 }
                    ))
                }
                let reason = (error as? APIError)?.errorDescription ?? "Please try again."
                toast = "Your reply wasn't posted. \(reason)"
            }
        }
    }

    // MARK: - Founding offer

    /// Dismiss the founding banner for this business — persisted so it
    /// stays hidden across launches (RN writes the same per-business flag
    /// to `AsyncStorage`).
    public func dismissFoundingBanner() {
        defaults.set(true, forKey: foundingDismissedKey)
        guard case let .loaded(content) = state else { return }
        state = .loaded(content.withFoundingOffer(nil))
    }

    /// Claim a numbered founding slot. On success RN alerts
    /// "You claimed founding slot #N!", hides the banner, and refreshes the
    /// dashboard so the founding badge appears.
    public func claimFoundingOffer() async {
        guard case let .loaded(content) = state,
              let offer = content.foundingOffer,
              !offer.isClaiming else { return }
        state = .loaded(
            content.withFoundingOffer(
                OwnerFoundingOffer(slotsRemaining: offer.slotsRemaining, isClaiming: true)
            )
        )
        do {
            let claim: FoundingSlotClaimDTO = try await client.request(
                BusinessFoundingEndpoints.claimFoundingOffer(businessId: businessId)
            )
            if let number = claim.slotNumber {
                toast = "You claimed founding slot #\(number)!"
            } else {
                toast = claim.message ?? "You claimed a founding slot!"
            }
            // The banner is gone for good once claimed — persist so a
            // refresh race can't bring it back.
            defaults.set(true, forKey: foundingDismissedKey)
            await refresh()
        } catch {
            logger.warning("Founding claim failed: \(error)")
            toast = (error as? APIError)?.errorDescription ?? "Failed to claim founding offer"
            if case let .loaded(current) = state {
                state = .loaded(
                    current.withFoundingOffer(
                        OwnerFoundingOffer(slotsRemaining: offer.slotsRemaining, isClaiming: false)
                    )
                )
            }
        }
    }

    /// `GET /founding-offer/status`, gated on the dismissal flag. Returns
    /// `nil` (no banner) when dismissed, when the offer is over, or when
    /// this business already holds a slot — RN's exact three-way gate.
    private func loadFoundingOffer() async -> OwnerFoundingOffer? {
        guard !defaults.bool(forKey: foundingDismissedKey) else { return nil }
        guard let status = try? await client.request(
            BusinessFoundingEndpoints.foundingOfferStatus,
            as: FoundingOfferStatusDTO.self
        ) else { return nil }
        return Self.foundingOffer(from: status, businessId: businessId)
    }

    /// Pure projection of the status payload (exposed for unit tests).
    static func foundingOffer(
        from status: FoundingOfferStatusDTO,
        businessId: String
    ) -> OwnerFoundingOffer? {
        let alreadyClaimed = (status.userBusinesses ?? []).contains { $0.businessUserId == businessId }
        let remaining = status.slotsRemaining ?? 0
        guard status.isOfferActive == true, !alreadyClaimed, remaining > 0 else { return nil }
        return OwnerFoundingOffer(slotsRemaining: remaining)
    }

    // MARK: - Fetch

    private func fetch() async {
        readGeneration &+= 1
        let generation = readGeneration
        // Both required reads can start together. Optional sections must not
        // keep the whole dashboard behind its loading placeholder.
        async let dashboardRead: BusinessDashboardResponse = client.request(
            BusinessesEndpoints.dashboard(businessId: businessId)
        )
        // 1. Public render (primary) — reuse the Business Profile projection so
        //    the owner frame reads exactly the public page. This also gives the
        //    not-found / error semantics for the whole screen. Only the page's
        //    own reads count; its reviews load with the optional sections.
        await profile.readPage()
        guard generation == readGeneration, !Task.isCancelled else { return }
        let publicProfile: BusinessProfileContent
        switch profile.state {
        case let .loaded(content):
            publicProfile = content
        case .notFound:
            state = .notFound
            return
        case let .error(message):
            state = .error(message: message)
            return
        case .loading:
            state = .error(message: "Couldn't load your business")
            return
        }

        // 2. Owner-scoped dashboard (required) — publish state + strength.
        let dashboard: BusinessDashboardResponse
        do {
            dashboard = try await dashboardRead
        } catch {
            guard generation == readGeneration, !Task.isCancelled else { return }
            dashboardReadFailed(error)
            return
        }
        guard generation == readGeneration, !Task.isCancelled else { return }
        var content = makeContent(
            publicProfile: publicProfile,
            dashboard: dashboard,
            insights: nil,
            reviews: []
        )
        let isOwner = content.access.isOwner == true
        // A refresh keeps the sections already on screen until their new reads finish.
        if case let .loaded(previous) = state {
            content = content
                .withAdditionalContent(insights: previous.insights, reviews: previous.reviews, liveInsights: .some(previous.liveInsights))
                .withFoundingOffer(isOwner ? previous.foundingOffer : nil)
        }
        state = .loaded(content)
        await loadAdditionalContent(generation: generation, includesFoundingOffer: isOwner)
    }

    /// A refusal or a missing business replaces the dashboard. Any other failure keeps a loaded one.
    private func dashboardReadFailed(_ error: Error) {
        switch error as? APIError {
        case .forbidden:
            state = .error(message: "You don't have access to this business.")
        case .notFound:
            state = .notFound
        default:
            if isLoaded {
                logger.debug("Business dashboard refresh failed, keeping the dashboard: \(error)")
            } else {
                state = .error(message: "Couldn't load your business")
            }
        }
    }

    private enum AdditionalContent {
        case publicProfile(BusinessProfileContent?)
        case insights(BusinessInsightsResponse?)
        case reviews([BusinessOwnerReviewDTO])
        case founding(OwnerFoundingOffer?)
        case money(canView: Bool?, foundingText: String?)
    }

    private func loadAdditionalContent(generation: Int, includesFoundingOffer: Bool) async {
        await withTaskGroup(of: AdditionalContent.self) { group in
            // The public page's reviews (`GET /api/users/id/:id`), which the preview shows.
            group.addTask { [profile] in
                await profile.readReviews()
                guard case let .loaded(content) = await profile.state else { return .publicProfile(nil) }
                return .publicProfile(content)
            }
            // The strip says "this week": its numbers are the last 7 days.
            group.addTask { [client, businessId] in
                await .insights(try? client.request(BusinessesEndpoints.insights(businessId: businessId, period: "7d")))
            }
            group.addTask { [client, businessId] in
                let response: BusinessOwnerReviewsResponse? = try? await client.request(
                    BusinessesEndpoints.reviews(businessId: businessId)
                )
                return .reviews(response?.reviews ?? [])
            }
            // The Money hub's switches: whether this member sees the business's money at all.
            group.addTask { [client, businessId] in
                let read = await BusinessMoneyViewModel.canView(businessId: businessId, client: client)
                return .money(canView: read.canView, foundingText: read.foundingText)
            }
            // Only the owner sees and can claim the banner (the claim route refuses everyone else).
            if includesFoundingOffer {
                group.addTask { await .founding(self.loadFoundingOffer()) }
            }
            for await result in group {
                guard generation == readGeneration, !Task.isCancelled,
                      case let .loaded(current) = state else {
                    group.cancelAll()
                    return
                }
                // Merge into the current content so another section finishing
                // cannot erase an optimistic review reply or a dismissed offer.
                switch result {
                case let .publicProfile(publicProfile):
                    state = .loaded(current.withAdditionalContent(publicProfile: publicProfile))
                case let .insights(insights):
                    // A failed read keeps the tiles on screen.
                    guard let insights else { continue }
                    state = .loaded(current.withAdditionalContent(
                        insights: insightTiles(from: insights),
                        liveInsights: .some(insights)
                    ))
                case let .reviews(reviews):
                    state = .loaded(current.withAdditionalContent(reviews: reviews.map(ownerReview)))
                case let .founding(offer):
                    state = .loaded(current.withFoundingOffer(defaults.bool(forKey: foundingDismissedKey) ? nil : offer))
                case let .money(canView, foundingText):
                    if let canView { canViewMoney = canView }
                    if canView != nil { foundingMoneyText = foundingText }
                }
            }
        }
    }
}

// MARK: - Projection (pure; testable)

extension BusinessOwnerViewModel {
    /// Compose the owner content from the public render + the owner-scoped
    /// fetches. Exposed `internal` so the projection can be unit-tested
    /// without sequencing six network responses.
    func makeContent(
        publicProfile: BusinessProfileContent,
        dashboard: BusinessDashboardResponse,
        insights: BusinessInsightsResponse?,
        reviews: [BusinessOwnerReviewDTO],
        foundingOffer: OwnerFoundingOffer? = nil
    ) -> BusinessOwnerContent {
        let isLive = dashboard.profile?.isPublished ?? false
        let mappedReviews = reviews.map(ownerReview)
        let pending = mappedReviews.filter { $0.reply == nil }.count
        return BusinessOwnerContent(
            businessId: businessId,
            isLive: isLive,
            editedMeta: editedMeta(updatedAt: dashboard.profile?.updatedAt, isLive: isLive),
            insights: insightTiles(from: insights),
            profileStrength: profileStrength(from: dashboard.onboarding),
            reviewsToReplyLabel: pending > 0 ? "\(pending) to reply" : nil,
            reviews: mappedReviews,
            publicProfile: publicProfile,
            canPostAsBusiness: BusinessOwnerContent.postingRoles.contains(dashboard.access?.roleBase ?? ""),
            foundingOffer: foundingOffer,
            isVerified: BusinessCardModel.isVerified(
                status: dashboard.profile?.verificationStatus,
                tier: dashboard.profile?.identityVerificationTier
            ),
            access: BusinessTeamAccessDTO(
                hasAccess: dashboard.access?.hasAccess == true,
                isOwner: dashboard.access?.isOwner,
                roleBase: dashboard.access?.roleBase,
                permissions: dashboard.access?.permissions ?? []
            ),
            liveInsights: insights
        )
    }

    func insightTiles(from insights: BusinessInsightsResponse?) -> [OwnerInsightTile] {
        guard let insights else { return [] }
        guard insights.isWaveF else { return legacyTiles(from: insights) }
        // Wave F: the last 7 days' views and action taps against the 7 days before (no pill when there is no trend),
        // and the all-time customer count with this week's newcomers.
        let week = BusinessInsightsPeriod.week
        let views = insights.views
        let taps = insights.funnel?.actionTaps
        let customers = insights.customers
        return [
            OwnerInsightTile(
                id: "views",
                icon: .eye,
                value: views.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Views",
                trend: BusinessTrendPill(views?.trendPct),
                spoken: views.map { tileSpoken("\(BusinessInsightsFormat.count($0.total, "page view")) in \(week.phrase)", $0.trendPct) }
                    ?? "Views aren\u{2019}t available right now"
            ),
            OwnerInsightTile(
                id: "actions",
                icon: .handPointer,
                value: taps.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Actions",
                trend: BusinessTrendPill(taps?.trend),
                spoken: taps.map { tileSpoken("\(BusinessInsightsFormat.count($0.total, "action tap")) in \(week.phrase)", $0.trend) }
                    ?? "Actions aren\u{2019}t available right now"
            ),
            OwnerInsightTile(
                id: "customers",
                icon: .usersRound,
                value: customers.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Customers",
                note: customers.map { "All-time \u{00B7} +\($0.newInPeriod) new" },
                spoken: customers.map {
                    "\(BusinessInsightsFormat.count($0.total, "customer")) all-time, \($0.newInPeriod) new in \(week.phrase)"
                } ?? "Customers aren\u{2019}t available right now"
            )
        ]
    }

    /// An older server, or `business_insights_v2` off: the tiles as they were.
    private func legacyTiles(from insights: BusinessInsightsResponse) -> [OwnerInsightTile] {
        [
            OwnerInsightTile(
                id: "views",
                icon: .eye,
                value: formatCount(insights.views?.total ?? 0),
                label: "Views",
                delta: trendLabel(insights.views?.legacyTrend)
            ),
            OwnerInsightTile(
                id: "followers",
                icon: .users,
                value: formatCount(insights.followers?.total ?? 0),
                label: "Followers",
                delta: trendLabel(insights.followers?.legacyTrend)
            ),
            OwnerInsightTile(
                id: "reviews",
                icon: .star,
                value: formatCount(insights.reviews?.count ?? 0),
                label: "Reviews",
                delta: trendLabel(insights.reviews?.legacyTrend)
            )
        ]
    }

    private func tileSpoken(_ base: String, _ trend: Int?) -> String {
        guard let pill = BusinessTrendPill(trend) else { return base }
        return "\(base), \(pill.spoken(comparedWith: .week))"
    }

    private func profileStrength(from onboarding: BusinessOnboardingDTO?) -> OwnerProfileStrength {
        guard let onboarding, onboarding.totalCount > 0 else {
            return OwnerProfileStrength(percent: 0, caption: "Finish setting up your page", steps: [])
        }
        let percent = Int((Double(onboarding.completedCount) / Double(onboarding.totalCount) * 100).rounded())
        let remaining = max(0, onboarding.totalCount - onboarding.completedCount)
        let caption = switch remaining {
        case 0: "Your page is complete"
        case 1: "One step from a complete page"
        default: "\(remaining) steps from a complete page"
        }
        let steps = onboarding.checklist.map { item in
            OwnerStrengthStep(id: item.key, label: item.label, done: item.done, ctaLabel: item.done ? nil : "Add")
        }
        return OwnerProfileStrength(percent: percent, caption: caption, steps: steps)
    }

    private func ownerReview(_ dto: BusinessOwnerReviewDTO) -> OwnerReviewItem {
        let meta = [relativeTimestamp(dto.createdAt), dto.gigTitle]
            .compactMap { $0?.isEmpty == false ? $0 : nil }
            .joined(separator: " · ")
        return OwnerReviewItem(
            id: dto.id,
            reviewerName: nonEmpty(dto.reviewerName) ?? "Anonymous",
            reviewerAvatarURL: dto.reviewerAvatar.flatMap(URL.init(string:)),
            meta: meta,
            rating: dto.rating,
            body: dto.comment ?? "",
            reply: nonEmpty(dto.ownerResponse),
            paidCustomer: dto.paidCustomer ?? false
        )
    }

    // MARK: - Formatting

    private func editedMeta(updatedAt: String?, isLive: Bool) -> String {
        if let relative = relativeTimestamp(updatedAt), !relative.isEmpty {
            return "Edited \(relative)"
        }
        return isLive ? "Live" : "Draft"
    }

    /// `1234 → "1.2k"`, `84 → "84"`.
    private func formatCount(_ value: Int) -> String {
        guard value >= 1000 else { return "\(value)" }
        let truncated = Double(value) / 1000
        return String(format: "%.1fk", truncated).replacingOccurrences(of: ".0k", with: "k")
    }

    /// Only positive trends render a pill — the tile draws a fixed up-arrow.
    private func trendLabel(_ trend: Int?) -> String? {
        guard let trend, trend > 0 else { return nil }
        return "\(trend)%"
    }

    private func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }

    private func relativeTimestamp(_ iso: String?) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = formatter.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else {
            return nil
        }
        let elapsed = Date().timeIntervalSince(date)
        switch elapsed {
        case ..<60: return "just now"
        case ..<3600: return "\(Int(elapsed / 60))m ago"
        case ..<86400: return "\(Int(elapsed / 3600))h ago"
        case ..<604_800: return "\(Int(elapsed / 86400))d ago"
        default: return "\(Int(elapsed / 604_800))w ago"
        }
    }
}
