//
//  BusinessReviewsSheet.swift
//  Pantopus
//
//  Every review of a business (board P2): the rating, how many are from paid
//  customers, the reviews page by page, and what "Paid customer" means.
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
        let answer: GigReviewsResponse = try await api.request(ReviewsEndpoints.forBusiness(businessId: businessId, page: next))
        try Task.checkCancellation()
        page = next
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

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            loading
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading reviews")
        case let .failed(message):
            ErrorState(message: message) { await model.load() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .loaded:
            list
        }
    }

    /// The blocks where the list will be: on a big screen the business's name, then the reviews side by side where the
    /// sheet has the width.
    @ViewBuilder private var loading: some View {
        if WideLayout.isBigScreen {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(width: 220, height: 40, cornerRadius: Radii.sm)
                if onWrite != nil { Shimmer(height: 48, cornerRadius: Radii.lg) }
                LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.s3) {
                    ForEach(0..<6, id: \.self) { _ in Shimmer(height: 110, cornerRadius: Radii.lg) }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: listWidth)
            .frame(maxWidth: .infinity)
        } else {
            VStack(spacing: Spacing.s3) {
                ForEach(0..<4, id: \.self) { _ in Shimmer(height: 110, cornerRadius: Radii.lg) }
                Spacer()
            }
            .padding(Spacing.s4)
        }
    }

    /// One review a row in a phone-wide sheet; side by side in a wide one.
    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: 280), spacing: Spacing.s3, alignment: .top)]
    }

    private var listWidth: CGFloat {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize) ? .infinity : 640
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                header
                if let onWrite {
                    PrimaryButton(title: "Write a review") { onWrite() }
                        .accessibilityIdentifier("businessReviews.write")
                }
                // No grid without reviews: an empty grid still adds the stack's spacing.
                if !model.cards.isEmpty {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.s3) {
                        ForEach(model.cards) { card in
                            BizReviewCard(card: card, businessName: businessName, onReport: onReport)
                                .onAppear {
                                    guard card.id == model.cards.last?.id, !model.moreFailed else { return }
                                    Task { await model.loadMore() }
                                }
                        }
                    }
                }
                if model.moreFailed {
                    GhostButton(title: "Show more") { await model.loadMore() }
                        .accessibilityIdentifier("businessReviews.more")
                } else if model.hasMore {
                    Shimmer(height: 110, cornerRadius: Radii.lg)
                }
                if model.paidCount > 0 { meaning }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: listWidth)
            .frame(maxWidth: .infinity)
        }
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
        .padding(.top, Spacing.s2)
    }
}
