//
//  RewardsView.swift
//  Pantopus
//
//  "Rewards" (Phase C1, from the side menu): the punch cards this person has something on, the newest first, and the gift
//  cards on their account while those are on. Each opens its business's page, where it is used in the bag: beside the
//  cards on a big screen, pushed elsewhere.
//

import SwiftUI

@MainActor
struct RewardsView: View {
    @State private var model = RewardsModel()
    /// The business open beside the cards on a big screen.
    @State private var opened: String?
    /// The card it was opened from: a business can have two.
    @State private var openedCard: String?
    /// The height the page has, for the middle of it while there is no card.
    @State private var height: CGFloat = 0
    /// How many cards lie side by side, for the arrow keys.
    @State private var across = 1
    @Environment(\.openBeside) private var openBeside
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
        // Ordered beside the cards: nobody comes back to them, so they are read again here.
        .onReceive(NotificationCenter.default.publisher(for: .storefrontOrdersChanged)) { _ in
            if WideLayout.mayBeBigScreen { Task { await model.load() } }
        }
        .toolbar(embedded ? .automatic : .hidden, for: .navigationBar)
        .accessibilityIdentifier("rewards")
    }

    /// On a big screen the cards keep a column and a card's business opens beside them. Without a card there is nothing to
    /// open: the page keeps the reading column.
    @ViewBuilder private var content: some View {
        let hasCards = !model.cards.isEmpty || model.giftCards?.isEmpty == false
        if WideLayout.mayBeBigScreen, let openBeside, hasCards || opened != nil || model.state == .loading {
            ListBesideDetail(
                opened: $opened,
                hasRows: hasCards,
                list: { beside in rewards(beside: beside) },
                detail: { openBeside(HubRoute.businessProfile(businessId: $0))?.tellsHubOfBookings() },
                placeholder: { besideNote }
            )
        } else {
            rewards(beside: false)
                // The note, the gift card's field and the buttons keep to one side of the half-folded Duo's crease.
                .readableColumnBesideFold()
        }
    }

    /// A reward to use now, with a button that opens its business; else what a tap does and how many cards there are.
    private var besideNote: BesideListNote {
        if let ready = model.cards.first(where: { $0.program.isActive && $0.progress.rewards > 0 }) {
            return BesideListNote(
                icon: .gift,
                title: ready.progress.rewards == 1 ? "A reward is ready" : "\(ready.progress.rewards) rewards are ready",
                line: "\(ready.program.rewardText)\(ready.progress.rewards == 1 ? "" : " each")\n\(ready.business.name)",
                action: BesideListNote.Action(title: "Open business", identifier: "rewards.openReady") {
                    open(ready.business, from: ready.id, beside: true)
                },
                identifier: "rewards.besidePlaceholder"
            )
        }
        return BesideListNote(
            icon: .ribbon,
            line: "Pick a card to see its business here.",
            counts: [
                BesideListNote.Count(label: "Punch cards", value: model.cards.count),
                BesideListNote.Count(label: "Gift cards", value: model.giftCards?.count ?? 0)
            ].filter { $0.value > 0 },
            identifier: "rewards.besidePlaceholder"
        )
    }

    @ViewBuilder
    private func rewards(beside: Bool) -> some View {
        switch model.state {
        case .loading:
            ScrollView {
                cardGrid { ForEach(0..<3, id: \.self) { _ in Shimmer(height: 150, cornerRadius: Radii.xl) } }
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
            loaded(beside: beside)
        }
    }

    private func loaded(beside: Bool) -> some View {
        ScrollView {
            ListKeySections(spacing: Spacing.s3) {
                if !model.cardsOff { punchCards(beside: beside) }
                if let gifts = model.giftCards {
                    giftCards(gifts, beside: beside)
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
                if model.hasNothing { ActivityHubStartButtons().padding(.top, Spacing.s2) }
            }
            .padding(Spacing.s4)
            .modifier(RewardsWithoutCard(isOn: shownCards.isEmpty && shownGifts.isEmpty, height: height))
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await model.load() }
        .accessibilityIdentifier("rewards.list")
        .listKeys(opened: opened == nil ? nil : openedCard, lines: cardLines) { id in
            let business = shownCards.first { $0.id == id }?.business ?? shownGifts.first { $0.id == id }?.business
            if let business { open(business, from: id, beside: beside) }
        }
    }

    private func cardLines(width _: CGFloat) -> [[String]] {
        [shownCards.map(\.id), shownGifts.map(\.id)].flatMap { $0.inLines(of: across) }
    }

    /// One card a row on every iPhone and at the accessibility text sizes; elsewhere as many as fit, none on the Duo's fold.
    private func cardGrid(@ViewBuilder _ cards: @escaping () -> some View) -> some View {
        FoldClearGrid(phone: 1, minimum: 280, spacing: Spacing.s3, cardsAcross: $across, content: cards)
    }

    private var shownCards: [LoyaltyCardDTO] {
        model.cardsOff ? [] : model.cards
    }

    private var shownGifts: [GiftCardDTO] {
        model.giftCards ?? []
    }

    private func open(_ business: RewardBusinessDTO, from card: String, beside: Bool) {
        if beside {
            openedCard = card
            opened = business.id
        } else {
            onOpenBusiness(business.id)
        }
    }

    // MARK: - Punch cards

    @ViewBuilder
    private func punchCards(beside: Bool) -> some View {
        header("Punch cards")
        if model.cards.isEmpty {
            EmptyBlock(
                icon: .ribbon,
                title: "No punch cards yet",
                message: "Order by card from a business with a punch card, and it shows up here."
            )
            .accessibilityIdentifier("rewards.cards.empty")
        } else {
            cardGrid {
                ForEach(model.cards) { card in
                    opening(card.business, from: card.id, beside: beside, cornerRadius: Radii.xl) {
                        PunchCardView(card: card.program, progress: card.progress, businessName: card.business.name)
                    }
                    .listKeyHighlight(card.id, cornerRadius: Radii.xl)
                    .accessibilityIdentifier("rewards.card.\(card.business.id)")
                }
            }
        }
    }

    /// A card that opens its business.
    private func opening(
        _ business: RewardBusinessDTO,
        from id: String,
        beside: Bool,
        cornerRadius: CGFloat,
        @ViewBuilder card: () -> some View
    ) -> some View {
        let isOpened = beside && opened == business.id
        return Button { open(business, from: id, beside: beside) } label: {
            card()
                .overlay {
                    if isOpened {
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .stroke(Theme.Color.business, lineWidth: 2)
                    }
                }
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: cornerRadius)
        .accessibilityHint("Opens \(business.name)")
        .accessibilityAddTraits(isOpened ? .isSelected : [])
    }

    // MARK: - Gift cards

    @ViewBuilder
    private func giftCards(_ gifts: [GiftCardDTO], beside: Bool) -> some View {
        header("Gift cards")
        if !gifts.isEmpty, let about = model.giftCardsAbout {
            Text(about)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 640, alignment: .leading)
                .accessibilityIdentifier("rewards.giftCards.about")
        }
        // No grid without cards: an empty grid is still a child of the stack and adds its spacing.
        if !gifts.isEmpty {
            cardGrid {
                ForEach(gifts) { gift in
                    opening(gift.business, from: gift.id, beside: beside, cornerRadius: Radii.lg) { row(gift) }
                        .listKeyHighlight(gift.id)
                        .accessibilityIdentifier("rewards.giftCard.\(gift.last4)")
                }
            }
        }
        if let reminder = model.reminder, !gifts.isEmpty || reminder.on { reminderSwitch(reminder) }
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

    /// "Tell me when a gift card gets low", for all of them.
    private func reminderSwitch(_ reminder: GiftCardReminderDTO) -> some View {
        Toggle(isOn: Binding(
            get: { model.reminderAsked ?? reminder.on },
            set: { on in Task { await model.setReminder(on) } }
        )) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(reminder.title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(reminder.text)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .tint(Theme.Color.primary600)
        .disabled(model.reminderAsked != nil)
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .frame(maxWidth: 640, alignment: .leading)
        .accessibilityIdentifier("rewards.giftCards.reminder")
    }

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
                if let held = gift.heldNote {
                    Text(held)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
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
                Text(gift.balanceCents > 0 || gift.heldNote != nil ? "of \(gift.initialText)" : "Used up")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            // An amount is never broken over two lines; the names beside it take less room.
            .lineLimit(1)
            .fixedSize()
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

/// No card yet: one short column in the middle of a big screen. A phone's page stays as wide as the page, from its top.
private struct RewardsWithoutCard: ViewModifier {
    let isOn: Bool
    let height: CGFloat

    func body(content: Content) -> some View {
        if isOn, WideLayout.mayBeBigScreen {
            // By value, so a code being typed stays as the Duo is closed.
            content
                .frame(maxWidth: WideLayout.isBigScreen ? 560 : .infinity)
                .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? height : 0)
        } else {
            content
        }
    }
}
