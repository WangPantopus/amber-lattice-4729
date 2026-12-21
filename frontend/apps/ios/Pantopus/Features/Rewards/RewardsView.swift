//
//  RewardsView.swift
//  Pantopus
//
//  "Rewards" (Phase C1, from the side menu): the punch cards this person has something on, the newest first, and the gift
//  cards on their account while those are on. Each opens its business's page, where it is used in the bag.
//

import SwiftUI

@MainActor
struct RewardsView: View {
    @State private var model = RewardsModel()
    let onBack: @MainActor () -> Void
    let onOpenBusiness: @MainActor (String) -> Void
    /// Drawn as the Rewards segment of "Orders, bookings & rewards" (`ActivityHubView`): its bar and title are the hub's.
    var embedded = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !embedded {
                ContentDetailTopBar(title: "Rewards", onBack: onBack, action: nil)
            }
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s8)
                    .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
            }
        }
        .task { await model.load() }
        .toolbar(embedded ? .automatic : .hidden, for: .navigationBar)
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
                if !model.cardsOff { punchCards }
                if let gifts = model.giftCards {
                    giftCards(gifts)
                } else if model.giftCardsFailed {
                    // Gift cards may be off for this person, so a failed read doesn't name them.
                    EmptyBlock(
                        icon: .alertCircle,
                        title: "Couldn't load all of your rewards",
                        message: "Pull down to try again."
                    )
                    .accessibilityIdentifier("rewards.part.failed")
                } else if model.cardsOff {
                    EmptyBlock(
                        icon: .ribbon,
                        title: "No rewards yet",
                        message: "Your rewards from businesses show up here."
                    )
                    .accessibilityIdentifier("rewards.empty")
                }
            }
            .padding(Spacing.s4)
        }
        .scrollDismissesKeyboard(.interactively)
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
            LazyVGrid(columns: Self.cardColumns, alignment: .leading, spacing: Spacing.s3) {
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
    }

    // MARK: - Gift cards

    @ViewBuilder
    private func giftCards(_ gifts: [GiftCardDTO]) -> some View {
        header("Gift cards")
        // No grid without cards: an empty grid is still a child of the stack and adds its spacing.
        if !gifts.isEmpty {
            LazyVGrid(columns: Self.cardColumns, alignment: .leading, spacing: Spacing.s3) {
                ForEach(gifts) { gift in
                    Button { onOpenBusiness(gift.business.id) } label: { row(gift) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens \(gift.business.name)")
                        .accessibilityIdentifier("rewards.giftCard.\(gift.last4)")
                }
            }
        }
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Got a gift card? Add it here and it's ready in your bag.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            GiftCardCodeField(problem: model.codeProblem, isAdding: model.isAdding) { await model.add(code: $0) }
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        // A field and its words keep a form's width on a big screen.
        .frame(maxWidth: 640, alignment: .leading)
        .accessibilityIdentifier("rewards.giftCards.add")
    }

    /// One card a row on every iPhone (none is two 280 pt cards wide); two or more side by side on an iPad and the
    /// open Duo.
    private static let cardColumns = [GridItem(.adaptive(minimum: 280), spacing: Spacing.s3, alignment: .top)]

    private func row(_ gift: GiftCardDTO) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            StorefrontItemPicture(url: gift.business.logoURL.flatMap(URL.init(string:)), size: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(gift.business.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text([gift.maskedCode, gift.fromName.map { "From \($0)" }].compactMap { $0 }.joined(separator: " \u{00B7} "))
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let note = gift.note, !note.isEmpty {
                    Text("\u{201C}\(note)\u{201D}")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: 2) {
                Text(gift.balanceText)
                    .scaledFont(17, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(gift.balanceCents > 0 ? Theme.Color.business : Theme.Color.appTextMuted)
                Text(gift.balanceCents > 0 ? "of \(gift.initialText)" : "Used up")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func header(_ text: String) -> some View {
        Text(text)
            .scaledFont(13, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, Spacing.s1)
    }
}
