//
//  TradeCard.swift
//  Pantopus
//
//  On an item's page: where the reader's trade about it stands. One card, the standing one first.
//

import SwiftUI

struct TradeCard: View {
    let model: ListingTradesModel
    /// The owner's way to the other offers.
    var onOtherOffers: (@MainActor () -> Void)?
    var onOpenItem: (@MainActor (String) -> Void)?

    var body: some View {
        if let trade = model.cardTrade {
            card(trade)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("trade.card")
        }
    }

    @ViewBuilder
    private func card(_ trade: ListingTradeDTO) -> some View {
        let first = TradeWords.first(trade)
        let target = trade.targetListing
        // What the proposer put in that can still be said to be theirs to sell.
        let given = trade.offeredListings.filter { $0.isOnSale && $0.title != nil }.map(TradeWords.title)
        let still = given.isEmpty ? ""
            : "Your \(TradeWords.listed(given)) \(given.count > 1 ? "are" : "is") still on sale."
        switch trade.status {
        case "accepted":
            box(
                trade.isMine ? "\(first) said yes to your trade" : "You and \(first) have a trade",
                line: "Everything here is off sale and kept.",
                kept: true
            ) {
                TradeSides(trade: trade, onOpenItem: onOpenItem)
                Text("Next: agree in a message where and when to meet. A public place is a good idea.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if !trade.isMine, let onOtherOffers {
                    textButton("Other offers", color: Theme.Color.primaryInk, identifier: "trade.otherOffers") {
                        onOtherOffers()
                    }
                }
                if trade.allows("call_off") {
                    textButton("Call off the trade", color: Theme.Color.error, identifier: "trade.callOff") {
                        model.ask(.callOff, trade, at: "card")
                    }
                    .asksAboutTrade(model, .callOff, trade, at: "card")
                    .disabled(model.busyId == trade.id)
                }
            }
        case "proposed" where !trade.isMine:
            box("\(first) offers a trade", line: "\(TradeWords.offered(trade)) for your \(TradeWords.title(target))") {
                PrimaryButton(title: "Look at it") { model.looking = TradeLook(id: trade.id) }
                    .accessibilityIdentifier("trade.look")
            }
        case "proposed":
            let lost = !target.isOnSale
            let short = !lost && trade.offeredListings.contains { !$0.isOnSale }
            if lost {
                box(
                    "\(TradeWords.title(target)) \(target.status == "sold" ? "is sold" : "isn\u{2019}t on sale now")",
                    line: "\(first) can\u{2019}t accept your offer now. If it comes back on sale, they could. \(still)",
                    warn: true
                ) { takeBack(trade) }
            } else if short {
                box("Something you offered isn\u{2019}t on sale", line: "\(first) can\u{2019}t accept this offer now.", warn: true) {
                    TradeSides(trade: trade, onOpenItem: onOpenItem)
                    takeBack(trade)
                }
            } else {
                box("You offered a trade", line: "Waiting for \(first) \u{00B7} \(TradeWords.day(trade.createdAt))") {
                    TradeSides(trade: trade, onOpenItem: onOpenItem)
                    takeBack(trade)
                }
            }
        case "declined":
            box(
                "\(first) said no to this trade",
                line: still.isEmpty ? "You can offer something else, or money."
                    : "\(still) You can offer something else, or money."
            ) { EmptyView() }
        default:
            if trade.ended == "no_answer" {
                box("Your trade offer ended", line: "\(first) didn\u{2019}t answer within 7 days. \(still)") { EmptyView() }
            } else if trade.isMine, target.status == "sold" {
                let mark = given.isEmpty ? "" : " If you did swap, mark your \(TradeWords.listed(given)) as sold too."
                box("This trade has ended", line: "\(first) marked \(TradeWords.title(target)) as sold.\(mark)") {
                    EmptyView()
                }
            } else {
                let all = TradeWords.everything(trade).allSatisfy(\.isOnSale)
                box("This trade was called off", line: all ? "Everything in it is on sale again." : "") { EmptyView() }
            }
        }
    }

    @ViewBuilder
    private func takeBack(_ trade: ListingTradeDTO) -> some View {
        if trade.allows("take_back") {
            GhostButton(title: "Take the offer back", isLoading: model.busyId == trade.id) {
                model.ask(.takeBack, trade, at: "card")
            }
            .asksAboutTrade(model, .takeBack, trade, at: "card")
            .accessibilityIdentifier("trade.takeBack")
        }
    }

    private func textButton(_ words: String, color: Color, identifier: String, action: @escaping @MainActor () -> Void)
        -> some View {
        Button(action: action) {
            Text(words)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(color)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func box(
        _ title: String,
        line: String,
        warn: Bool = false,
        kept: Bool = false,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(title)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(warn ? Theme.Color.warning : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if !line.isEmpty {
                    Text(line.trimmingCharacters(in: .whitespaces))
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .dealBox(tone: warn ? .warning : .plain)
        .overlay {
            if kept {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.primary600, lineWidth: 1.5)
            }
        }
    }
}
