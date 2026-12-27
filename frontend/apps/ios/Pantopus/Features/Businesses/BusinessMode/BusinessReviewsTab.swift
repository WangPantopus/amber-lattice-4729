//
//  BusinessReviewsTab.swift
//  Pantopus
//
//  Business Mode's Customers · Reviews: what people wrote about the business, each with its reply box, as the
//  dashboard's own Reviews section draws them, which stays there too. On a big screen they stand side by side, the
//  rating first among them. Android: `BusinessReviewsScreen`.
//

import SwiftUI

// MARK: - Model

@Observable
@MainActor
final class BusinessReviewRepliesModel {
    enum Phase: Equatable { case loading, empty, loaded, failed }

    private(set) var phase = Phase.loading
    /// Newest first, as far as they have been read.
    private(set) var reviews: [OwnerReviewItem] = []
    private(set) var average = 0.0
    /// How many there are in all, not only the ones read so far.
    private(set) var total = 0
    /// Each star's share, from 5 down to 1; empty when it isn't known, which draws no bars.
    private(set) var shares: [Double] = []
    /// There are older ones to read.
    private(set) var hasMore = false
    /// The older ones couldn't be read.
    private(set) var moreFailed = false
    /// Why a reply wasn't posted.
    var notice: ToastMessage?

    @ObservationIgnored private let businessId: String
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var pages = 1
    @ObservationIgnored private var latestRead: UUID?
    @ObservationIgnored private var readingMore: Task<Void, Never>?

    /// The most the server gives at a time.
    private static let pageSize = 50

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    /// "2 to reply"; "14+ to reply" while older ones aren't read yet; nil when each has its answer.
    var toReply: String? {
        let waiting = reviews.filter { $0.reply == nil }.count
        return waiting == 0 ? nil : "\(waiting)\(hasMore ? "+" : "") to reply"
    }

    /// On every arrival: what is shown stays while the newest are read again.
    func read() async {
        let this = UUID()
        latestRead = this
        do {
            let answer: BusinessOwnerReviewsResponse = try await api.request(
                BusinessesEndpoints.reviews(businessId: businessId, limit: Self.pageSize)
            )
            guard latestRead == this else { return }
            show(answer)
        } catch {
            guard latestRead == this, !Task.isCancelled, phase == .loading else { return }
            phase = .failed
        }
    }

    func retry() async {
        phase = .loading
        await read()
    }

    /// The next, older page, as the list's end comes into view or its Try again is tapped.
    func readMore() {
        guard hasMore, readingMore == nil else { return }
        moreFailed = false
        readingMore = Task { [weak self] in
            await self?.readOlder()
            self?.readingMore = nil
        }
    }

    /// The reply shows at once; a refused one goes away again and says why (the box keeps the words).
    func reply(to reviewId: String, with text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        mark(reviewId, reply: words)
        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await api.request(
                    BusinessesEndpoints.respondToReview(businessId: businessId, reviewId: reviewId, response: words)
                )
                // Again: a read that was already on its way answers without it.
                mark(reviewId, reply: words)
            } catch {
                mark(reviewId, reply: nil)
                let reason = (error as? APIError)?.errorDescription ?? "Please try again."
                notice = ToastMessage(text: "Your reply wasn't posted. \(reason)", kind: .error)
            }
        }
    }

    private func readOlder() async {
        do {
            let answer: BusinessOwnerReviewsResponse = try await api.request(
                BusinessesEndpoints.reviews(businessId: businessId, page: pages + 1, limit: Self.pageSize)
            )
            pages += 1
            let known = Set(reviews.map(\.id))
            reviews += answer.reviews.map { BusinessOwnerViewModel.ownerReview($0) }.filter { !known.contains($0.id) }
            hasMore = answer.reviews.count == Self.pageSize
        } catch {
            moreFailed = true
        }
    }

    private func show(_ answer: BusinessOwnerReviewsResponse) {
        let newest = answer.reviews.map { BusinessOwnerViewModel.ownerReview($0) }
        guard !newest.isEmpty else {
            reviews = []
            pages = 1
            hasMore = false
            phase = .empty
            return
        }
        // Older pages stay as they were read.
        let ids = Set(newest.map(\.id))
        let older = pages > 1 ? reviews.filter { !ids.contains($0.id) } : []
        reviews = newest + older
        if pages == 1 { hasMore = newest.count == Self.pageSize }
        average = answer.averageRating ?? 0
        total = answer.total ?? newest.count
        let stars = [5, 4, 3, 2, 1].map { answer.distribution?["\($0)"] ?? 0 }
        let given = stars.reduce(0, +)
        shares = given > 0 ? stars.map { Double($0) / Double(given) } : []
        phase = .loaded
    }

    private func mark(_ reviewId: String, reply: String?) {
        reviews = reviews.map { review in
            guard review.id == reviewId else { return review }
            return OwnerReviewItem(
                id: review.id,
                reviewerName: review.reviewerName,
                reviewerAvatarURL: review.reviewerAvatarURL,
                meta: review.meta,
                rating: review.rating,
                body: review.body,
                reply: reply,
                paidCustomer: review.paidCustomer
            )
        }
    }
}

// MARK: - View

struct BusinessReviewsTab: View {
    private let businessName: String
    /// The person may answer for the business; without it the reviews read as they are.
    private let canReply: Bool
    /// The last notice or link that asked for the reviews: they are read again for it.
    private let asked: UUID?
    @State private var model: BusinessReviewRepliesModel
    @Environment(\.scenePhase) private var scenePhase

    init(context: BusinessTabContext) {
        businessName = context.businessName
        asked = context.asked?.subTab == .reviews ? context.asked?.id : nil
        canReply = context.access?.business("reviews.respond") == true
        _model = State(initialValue: BusinessReviewRepliesModel(businessId: context.businessId))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            switch model.phase {
            case .loading: loading
            case .empty: empty
            case .failed: failed
            case .loaded: list
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                ToastView(message: notice)
                    .padding(.bottom, Spacing.s8)
                    .dismissToast(after: notice) { model.notice = nil }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessReviews")
        // As the tab shows, for each ask, and back in the app: a new review is there without a pull.
        .task(id: "\(asked?.uuidString ?? "") \(scenePhase == .active)") {
            guard scenePhase == .active else { return }
            await model.read()
        }
    }

    private var list: some View {
        ScrollView {
            LevelCardGrid(phoneSpacing: Spacing.s2) {
                rating
                ForEach(model.reviews) { review in
                    ReviewReplyComposer(review: review, businessName: businessName, onSubmit: replier(to: review))
                }
                if model.hasMore { older }
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
        .refreshable { await Task { await model.read() }.value }
        .accessibilityIdentifier("businessReviews.list")
    }

    /// The stars, and how many people wait for a word back: over the reviews, or the first card among them.
    private var rating: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            RatingDistribution(average: model.average, count: model.total, distribution: model.shares)
            if canReply, let toReply = model.toReply {
                Text(toReply)
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .padding(.top, Spacing.s1)
                    .accessibilityIdentifier("businessReviews.toReply")
            }
        }
    }

    private func replier(to review: OwnerReviewItem) -> (@MainActor (String) -> Void)? {
        guard canReply else { return nil }
        return { model.reply(to: review.id, with: $0) }
    }

    /// Coming into view asks for the next page, again after each one.
    @ViewBuilder private var older: some View {
        if model.moreFailed {
            HStack(spacing: Spacing.s2) {
                Text("Couldn't load the older reviews.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: Spacing.s2)
                Button { model.readMore() } label: {
                    Text("Try again")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("businessReviews.more.retry")
            }
        } else {
            Shimmer(height: 104, cornerRadius: Radii.lg)
                .task(id: model.reviews.count) { model.readMore() }
        }
    }

    private var loading: some View {
        VStack(spacing: Spacing.s2) {
            LevelCardGrid(phoneSpacing: Spacing.s2) {
                Shimmer(height: 104, cornerRadius: Radii.lg)
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 124, cornerRadius: Radii.lg) }
            }
            Spacer(minLength: Spacing.s0)
        }
        .wideColumnsMargins(Spacing.s4)
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("businessReviews.loading")
    }

    private var empty: some View {
        EmptyState(
            icon: .star,
            headline: "No reviews yet",
            subcopy: "When a customer reviews this business, you can read it and reply here.",
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .centeredClearOfFold()
        .accessibilityIdentifier("businessReviews.empty")
    }

    private var failed: some View {
        EmptyState(
            icon: .alertCircle,
            headline: "Couldn't load the reviews",
            subcopy: "Check your connection and try again.",
            cta: EmptyState.CTA(title: "Try again") { await model.retry() },
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .centeredClearOfFold()
        .accessibilityIdentifier("businessReviews.error")
    }
}
