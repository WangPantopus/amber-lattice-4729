//
//  TradeWholeView.swift
//  Pantopus
//
//  "Trade offer": who it is from, both sides, what a yes does, and the answer pinned under it.
//

import SwiftUI

/// Where a trade's card on the item's page can lead.
struct TradePlaces {
    var onMessage: (@MainActor (ListingTradeDTO) -> Void)?
    var onOpenItem: (@MainActor (String) -> Void)?
}

extension TradePlaces {
    /// "Message" opens the chat with the other one, about this item.
    init(
        chat: (@MainActor (InboxConversationDestination) -> Void)?,
        onOpenItem: (@MainActor (String) -> Void)?
    ) {
        self.init(onOpenItem: onOpenItem)
        guard let chat else { return }
        onMessage = { trade in
            if let destination = TradeWords.chat(trade) { chat(destination) }
        }
    }
}

struct TradeWholeView: View {
    let model: ListingTradesModel
    let tradeId: String
    let onBack: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isOpenedBesideList) private var isBeside
    /// Opened over this page, not on the tab's stack: a page added there would take this one away, and Back would skip it.
    @State private var opened: ItemPlace?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: "Trade offer", onBack: onBack) {}
            if let trade = model.trade(tradeId) {
                ScrollView {
                    content(trade)
                        .wideColumnsMargins()
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                }
                .refreshable { await model.read() }
                .overlay(alignment: .bottom) { said }
                footer(trade)
            } else {
                DealSkeleton().padding(Spacing.s4)
                Spacer()
            }
        }
        .background(Theme.Color.appBg)
        .navigationBarHiddenUnlessBesideList()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trade.whole")
        .wideColumnsScreen()
        .onAppear { model.pageAppears(tradeId) }
        .onDisappear { model.pageGoes(tradeId, isBeside: isBeside) }
        .navigationDestination(item: $opened) { place in
            ItemPlaceView(place: place) { opened = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(place)
        }
    }

    /// Why an answer didn't go through, above the buttons: the page behind can't be seen.
    @ViewBuilder private var said: some View {
        if let toast = model.pageToast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast) { model.pageToast = nil }
                .accessibilityIdentifier("trade.said")
        }
    }

    private func openItem(_ id: String) {
        opened = .listing(id)
    }

    /// The chat with the other one, about this item.
    private func message(_ trade: ListingTradeDTO) {
        guard let person = trade.otherPerson?.personId else { return }
        let topic = ChatInitialTopic(
            topicType: "listing", topicRefId: trade.targetListing.id, title: TradeWords.title(trade.targetListing)
        )
        opened = .person(id: person, name: TradeWords.name(trade), topic: topic)
    }

    private func content(_ trade: ListingTradeDTO) -> some View {
        // Two columns on a big screen wide enough, the offer on one side of the Duo's fold; else down one column.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                person(trade)
                TradeSides(trade: trade, onOpenItem: openItem)
                    .dealBox()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .placeColumn(.leading, order: 0)
            answering(trade)
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
        }
    }

    /// Their words, the way to ask, where it stands and what a yes does.
    private func answering(_ trade: ListingTradeDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let note = trade.message, !note.isEmpty {
                Text("\u{201C}\(note)\u{201D}")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            if trade.status == "proposed", canAsk(trade) {
                DecisionButton(
                    act: Decision.Act(id: "ask", title: "Ask \(TradeWords.first(trade)) a question", style: .outlined, icon: .send)
                ) { message(trade) }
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
                GhostButton(title: "Message \(TradeWords.first(trade))") { message(trade) }
                    .accessibilityIdentifier("trade.ask")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func canAsk(_ trade: ListingTradeDTO) -> Bool {
        trade.otherPerson?.personId != nil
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
                if let person = trade.otherPerson?.personId {
                    Button { opened = .profile(person) } label: {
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
            // In two columns the buttons stand under the right one, as drawn.
            Group {
                if WideLayout.mayBeBigScreen {
                    WideColumns {
                        Color.clear.frame(height: 1).accessibilityHidden(true).placeColumn(.leading, order: 0)
                        answers(trade).placeColumn(.trailing, order: 1)
                    }
                    .wideColumnsMargins()
                } else {
                    answers(trade).padding(.horizontal, Spacing.s4)
                }
            }
            .padding(.vertical, Spacing.s4)
            .background(Theme.Color.appSurface)
        }
    }

    private func answers(_ trade: ListingTradeDTO) -> some View {
        TradeAnswers(isStacked: typeSize.isAccessibilitySize) {
            if trade.allows("decline") {
                GhostButton(
                    title: "Decline",
                    isLoading: model.busyId == trade.id && model.responding == .decline,
                    isEnabled: model.busyId == nil
                ) { model.ask(.decline, trade, at: "whole") }
                    .asksAboutTrade(model, .decline, trade, at: "whole")
                    .accessibilityIdentifier("trade.decline")
            }
        } yes: {
            if trade.allows("accept") {
                PrimaryButton(
                    title: "Accept trade",
                    isLoading: model.busyId == trade.id && model.responding == .accept,
                    isEnabled: model.busyId == nil && !TradeWords.isGone(trade)
                ) { await model.accept(trade) }
                    .accessibilityIdentifier("trade.accept")
            }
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
