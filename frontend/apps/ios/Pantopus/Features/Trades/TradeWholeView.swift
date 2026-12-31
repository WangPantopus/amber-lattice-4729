//
//  TradeWholeView.swift
//  Pantopus
//
//  "Trade offer": who it is from, both sides, what a yes does, and the answer pinned under it.
//

import SwiftUI

/// Where a trade's page can lead.
struct TradePlaces {
    var onMessage: (@MainActor (ListingTradeDTO) -> Void)?
    var onOpenProfile: (@MainActor (String) -> Void)?
    var onOpenItem: (@MainActor (String) -> Void)?
}

extension TradePlaces {
    /// "Message" opens the chat with the other one, about this item.
    init(
        chat: (@MainActor (InboxConversationDestination) -> Void)?,
        onOpenProfile: (@MainActor (String) -> Void)?,
        onOpenItem: (@MainActor (String) -> Void)?
    ) {
        self.init(onOpenProfile: onOpenProfile, onOpenItem: onOpenItem)
        guard let chat else { return }
        onMessage = { trade in
            if let destination = TradeWords.chat(trade) { chat(destination) }
        }
    }
}

struct TradeWholeView: View {
    let model: ListingTradesModel
    let tradeId: String
    let places: TradePlaces
    let onBack: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: "Trade offer", onBack: onBack) {}
            if let trade = model.trade(tradeId) {
                ScrollView {
                    content(trade)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                }
                .refreshable { await model.read() }
                footer(trade)
            } else {
                DealSkeleton().padding(Spacing.s4)
                Spacer()
            }
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trade.whole")
    }

    private func content(_ trade: ListingTradeDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            person(trade)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                TradeSides(trade: trade, onOpenItem: places.onOpenItem)
                if let message = trade.message, !message.isEmpty {
                    Text("\u{201C}\(message)\u{201D}")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            .dealBox()
            if trade.status == "proposed", canAsk(trade) {
                Button { places.onMessage?(trade) } label: {
                    Text("Ask \(TradeWords.first(trade)) a question")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("trade.ask")
            }
            if let state = state(of: trade) {
                DealCard(title: state, identifier: "trade.state")
            }
            if TradeWords.isGone(trade) {
                let stays = !trade.isMine && trade.targetListing.isOnSale
                    ? " Your \(TradeWords.title(trade.targetListing)) is still on sale." : ""
                DealCard(
                    title: "This can\u{2019}t be accepted any more",
                    line: "Something in this trade isn\u{2019}t available now.\(stays)",
                    tone: .warning,
                    identifier: "trade.gone"
                )
            }
            if trade.allows("accept"), !TradeWords.isGone(trade) { ifAccepted }
            if trade.status == "accepted", canAsk(trade) {
                GhostButton(title: "Message \(TradeWords.first(trade))") { places.onMessage?(trade) }
                    .accessibilityIdentifier("trade.ask")
            }
        }
    }

    private func canAsk(_ trade: ListingTradeDTO) -> Bool {
        places.onMessage != nil && trade.otherPerson?.personId != nil
    }

    private func person(_ trade: ListingTradeDTO) -> some View {
        HStack(spacing: Spacing.s3) {
            TradeFace(trade: trade, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(TradeWords.name(trade))
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(TradeWords.ago(trade.createdAt))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let person = trade.otherPerson?.personId, let open = places.onOpenProfile {
                    Button { open(person) } label: {
                        Text("See their profile")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 32, alignment: .leading)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("trade.profile")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func state(of trade: ListingTradeDTO) -> String? {
        switch trade.status {
        case "accepted": return "You two have a trade. Everything here is off sale and kept."
        case "declined": return "This trade was declined."
        case "completed": return "This trade is finished."
        case "cancelled":
            if trade.ended == "taken_back" { return "\(TradeWords.first(trade)) took this offer back." }
            if trade.ended == "no_answer" { return "This offer ended after 7 days without an answer." }
            return "This trade was called off."
        default: return nil
        }
    }

    private var ifAccepted: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("If you accept")
                .scaledFont(16, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            effect(.lock, "Everything in this trade comes off sale and is kept for it.")
            effect(.messageCircle, "You two agree in a message where and when to meet.")
            effect(.undo2, "Either of you can still call it off.")
            effect(.info, "Look everything over before you swap. Pantopus doesn\u{2019}t check it and can\u{2019}t get it back for you.")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .dealBox()
    }

    private func effect(_ icon: PantopusIcon, _ words: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: Theme.Color.appTextSecondary)
                .padding(.top, 2)
                .accessibilityHidden(true)
            Text(words)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private func footer(_ trade: ListingTradeDTO) -> some View {
        if trade.allows("decline") || trade.allows("accept") {
            HStack(spacing: Spacing.s2) {
                if trade.allows("decline") {
                    GhostButton(title: "Decline") { model.ask(.decline, trade, at: "whole") }
                        .asksAboutTrade(model, .decline, trade, at: "whole")
                        .accessibilityIdentifier("trade.decline")
                }
                if trade.allows("accept") {
                    PrimaryButton(
                        title: "Accept trade",
                        isLoading: model.busyId == trade.id,
                        isEnabled: !TradeWords.isGone(trade)
                    ) { await model.accept(trade) }
                        .accessibilityIdentifier("trade.accept")
                }
            }
            .padding(Spacing.s4)
            .padBottomActionWidth()
            .background(Theme.Color.appSurface)
        }
    }
}

/// The other person's picture, or their initials.
struct TradeFace: View {
    let trade: ListingTradeDTO
    var size: CGFloat = 40

    var body: some View {
        AsyncImage(url: trade.otherPerson?.avatarUrl.flatMap(URL.init(string:))) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Theme.Color.primary50.overlay(
                Text(TradeWords.initials(TradeWords.name(trade)))
                    .font(.system(size: size * 0.38, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInk)
            )
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}
