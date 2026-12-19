//
//  RewardsView.swift
//  Pantopus
//
//  "Rewards" (Phase C1, from the side menu): the punch cards this person has something on, the newest first. Each opens
//  its business's page, where a reward comes off in the bag.
//

import SwiftUI

@MainActor
struct RewardsView: View {
    @State private var model = RewardsModel()
    let onBack: @MainActor () -> Void
    let onOpenBusiness: @MainActor (String) -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Rewards", onBack: onBack, action: nil)
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.load() }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("rewards")
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ScrollView {
                VStack(spacing: Spacing.s3) {
                    ForEach(0..<3, id: \.self) { _ in Shimmer(height: 150, cornerRadius: Radii.xl) }
                }
                .padding(Spacing.s4)
            }
            .accessibilityIdentifier("rewards.loading")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your rewards",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .frame(maxHeight: .infinity)
        case .loaded:
            loaded
        }
    }

    private var loaded: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                punchCards
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await model.load() }
        .accessibilityIdentifier("rewards.list")
    }

    // MARK: - Punch cards

    @ViewBuilder private var punchCards: some View {
        header("Punch cards")
        if model.cards.isEmpty {
            EmptyBlock(
                icon: .ribbon,
                title: "No punch cards yet",
                message: "Order by card from a business with a punch card, and it shows up here."
            )
            .accessibilityIdentifier("rewards.cards.empty")
        } else {
            ForEach(model.cards) { card in
                Button { onOpenBusiness(card.business.id) } label: {
                    PunchCardView(card: card.program, progress: card.progress, businessName: card.business.name)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens \(card.business.name)")
                .accessibilityIdentifier("rewards.card.\(card.business.id)")
            }
        }
    }

    private func header(_ text: String) -> some View {
        Text(text)
            .scaledFont(13, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, Spacing.s1)
    }
}
