//
//  BusinessReviewsSheet.swift
//  Pantopus
//
//  Every review of a business (board P2): the rating, how many are from paid
//  customers, the reviews page by page, and what "Paid customer" means. On a
//  big screen the rating with its bars and the word about paid customers are
//  the first two cards, and the reviews stand two across under them.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class BusinessReviewsModel {
    enum Phase: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var phase: Phase = .loading
    private(set) var cards: [BusinessReviewCard] = []
    private(set) var average: Double?
    private(set) var total = 0
    private(set) var paidCount = 0
    /// Each star's share, from 5 down to 1; empty when it isn't known, which draws no bars.
    private(set) var shares: [Double] = []
    private(set) var hasMore = false
    private(set) var isLoadingMore = false
    /// The next page couldn't be read; what is shown stays.
    private(set) var moreFailed = false

    private let businessId: String
    private let api: APIClient
    @ObservationIgnored private var page = 0

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        guard cards.isEmpty else { return }
        phase = .loading
        do {
            try await read(page: 1)
            phase = .loaded
        } catch {
            guard !Task.isCancelled else { return }
            phase = .failed(message: (error as? APIError)?.errorDescription ?? "Couldn't load the reviews.")
        }
    }

    func loadMore() async {
        guard hasMore, !isLoadingMore else { return }
        isLoadingMore = true
        moreFailed = false
        defer { isLoadingMore = false }
        do {
            try await read(page: page + 1)
        } catch {
            moreFailed = !Task.isCancelled
        }
    }

    private func read(page next: Int) async throws {
        let read: BusinessReviewsAnswer = try await api.request(ReviewsEndpoints.forBusiness(businessId: businessId, page: next))
        try Task.checkCancellation()
        let answer = read.answer
        page = next
        shares = read.shares
        average = answer.averageRating
        total = answer.total ?? answer.reviews.count
        paidCount = answer.paidCustomerCount ?? 0
        hasMore = answer.hasMore ?? false
        // A review posted between two pages moves one along: it isn't drawn twice.
        let known = Set(cards.map(\.id))
        cards += answer.reviews.filter { !known.contains($0.id) }.map(Self.card)
    }

    private static func card(_ dto: GigReviewDTO) -> BusinessReviewCard {
        let reply = dto.ownerResponse?.trimmingCharacters(in: .whitespacesAndNewlines)
        return BusinessReviewCard(
            id: dto.id,
            reviewerName: dto.reviewerName ?? "Anonymous",
            reviewerAvatarURL: dto.reviewerAvatar.flatMap(URL.init(string:)),
            rating: dto.rating,
            body: dto.comment ?? "",
            timestamp: BusinessProfileViewModel.reviewTime(dto.createdAt),
            ownerReply: reply?.isEmpty == false ? reply : nil,
            paidCustomer: dto.paidCustomer ?? false,
            reviewerId: dto.reviewerID,
            photoURLs: dto.mediaURLs
        )
    }
}

/// The answer with how many people gave each number of stars, which a person's own reviews don't show.
private struct BusinessReviewsAnswer: Decodable {
    let answer: GigReviewsResponse
    let shares: [Double]

    private enum CodingKeys: String, CodingKey {
        case distribution
    }

    init(from decoder: Decoder) throws {
        answer = try GigReviewsResponse(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let given = (try? container.decodeIfPresent([String: Int].self, forKey: .distribution)) ?? [:]
        let stars = [5, 4, 3, 2, 1].map { given["\($0)"] ?? 0 }
        let all = stars.reduce(0, +)
        shares = all > 0 ? stars.map { Double($0) / Double(all) } : []
    }
}

struct BusinessReviewsSheet: View {
    let businessName: String
    let onWrite: (@MainActor () -> Void)?
    let onReport: @MainActor (BusinessReviewCard) -> Void
    let onClose: @MainActor () -> Void

    @State private var model: BusinessReviewsModel
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The sheet's width, for the reviews side by side on a wide sheet.
    @State private var width: CGFloat = 0

    init(
        businessId: String,
        businessName: String,
        onWrite: (@MainActor () -> Void)?,
        onReport: @escaping @MainActor (BusinessReviewCard) -> Void,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.businessName = businessName
        self.onWrite = onWrite
        self.onReport = onReport
        self.onClose = onClose
        _model = State(initialValue: BusinessReviewsModel(businessId: businessId))
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Reviews")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Done", action: onClose)
                            .accessibilityIdentifier("businessReviews.done")
                    }
                }
        }
        .presentationDragIndicator(.visible)
        // A long list: a page-sized sheet on an iPad, with the reviews side by side; phones keep their sheet.
        .presentationSizingPageOnIPad()
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .accessibilityIdentifier("businessReviews")
        .closesOnEscape("Done", perform: onClose)
        .task { await model.load() }
    }

    /// Two reviews side by side, each wide enough to read. The open Duo's sheet and a narrow window's keep one column.
    private var isWide: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
            && width >= 2 * Self.narrowestCard + WideLayout.gap + 2 * Spacing.s4
    }

    private static let narrowestCard: CGFloat = 320

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if isWide { Shimmer(width: 200, height: 24, cornerRadius: Radii.sm) }
                LevelCardGrid(minimum: Self.narrowestCard, phoneSpacing: Spacing.s3) {
                    ForEach(0..<(isWide ? 8 : 4), id: \.self) { _ in Shimmer(height: 110, cornerRadius: Radii.lg) }
                }
                Spacer()
            }
            .padding(Spacing.s4)
            .frame(maxWidth: isWide ? .infinity : 640)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading reviews")
        case let .failed(message):
            ErrorState(message: message) { await model.load() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .loaded:
            list
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                heading
                // One review a row in a phone-wide sheet; side by side in a wide one, after the rating and the paid
                // customers. No grid without reviews: an empty grid still adds the stack's spacing.
                if isWide || !model.cards.isEmpty {
                    LevelCardGrid(minimum: Self.narrowestCard, phoneSpacing: Spacing.s3) {
                        if isWide {
                            RatingDistribution(average: model.average ?? 0, count: model.total, distribution: model.shares)
                            if model.paidCount > 0 { paid }
                        }
                        ForEach(model.cards) { card in
                            BizReviewCard(card: card, businessName: businessName, onReport: onReport)
                                .onAppear {
                                    guard card.id == model.cards.last?.id, !model.moreFailed else { return }
                                    Task { await model.loadMore() }
                                }
                        }
                        if isWide, model.hasMore, !model.moreFailed { Shimmer(height: 110, cornerRadius: Radii.lg) }
                    }
                }
                if model.moreFailed {
                    GhostButton(title: "Show more") { await model.loadMore() }
                        .accessibilityIdentifier("businessReviews.more")
                        .padBottomActionWidth()
                } else if model.hasMore, !isWide {
                    Shimmer(height: 110, cornerRadius: Radii.lg)
                }
                if model.paidCount > 0, !isWide { meaning.padding(.top, Spacing.s2) }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: isWide ? .infinity : 640)
            .frame(maxWidth: .infinity)
        }
    }

    /// Whose reviews, and the way to write one: under each other, or at the two ends of a wide sheet, where the numbers
    /// are the first card's.
    @ViewBuilder private var heading: some View {
        if isWide {
            HStack(spacing: Spacing.s4) {
                Text(businessName)
                    .scaledFont(20, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("businessReviews.header")
                Spacer(minLength: Spacing.s0)
                if onWrite != nil { write.frame(width: 220) }
            }
            .frame(minHeight: 44)
        } else {
            header
            write
        }
    }

    @ViewBuilder private var write: some View {
        if let onWrite {
            PrimaryButton(title: "Write a review") { onWrite() }
                .accessibilityIdentifier("businessReviews.write")
        }
    }

    /// How many paid before writing, and what that means: a card beside the rating.
    private var paid: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("\(model.paidCount) from paid customer\(model.paidCount == 1 ? "" : "s")")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            meaning
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessReviews.paid")
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(businessName)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(numbers)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessReviews.header")
    }

    /// "4.8 from 23 reviews · 17 from paid customers"
    private var numbers: String {
        let reviews = "\(model.total) review\(model.total == 1 ? "" : "s")"
        var text = model.average.map { "\($0.formatted(.number.precision(.fractionLength(1)))) from \(reviews)" } ?? reviews
        if model.paidCount > 0 {
            text += " · \(model.paidCount) from paid customer\(model.paidCount == 1 ? "" : "s")"
        }
        return text
    }

    private var meaning: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.shieldCheck, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(
                "\u{201C}Paid customer\u{201D} means this person paid \(businessName) through Pantopus before writing. "
                    + "A business can\u{2019}t add or remove it."
            )
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}
