//
//  TradeSwapSheets.swift
//  Pantopus
//
//  Over the item's page while finishing: "Do you both have your things?", and a trade that can't be finished.
//

import SwiftUI

struct TradeBothHaveSheet: View {
    let model: ListingTradesModel
    let trade: ListingTradeDTO

    var body: some View {
        let first = TradeWords.first(trade)
        sheet("Do you both have your things?") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                has("You have", things(TradeWords.theirs(trade), money: trade.isMine ? nil : TradeWords.money(trade)))
                has("\(first) has", things(TradeWords.mine(trade), money: trade.isMine ? TradeWords.money(trade) : nil))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
            Text("\(first) is asked too, and the trade is finished once you both say yes. Until then everything stays off sale and kept.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PrimaryButton(title: "Yes, we\u{2019}ve swapped", isLoading: model.busyId == trade.id) {
                await model.swapped(trade, "yes")
            }
            .accessibilityIdentifier("trade.swap.yes")
            GhostButton(title: "Not yet") { model.sheet = nil }
                .accessibilityIdentifier("trade.swap.notYet")
        }
    }

    private func things(_ things: [TradeThingDTO], money: Double?) -> String {
        TradeWords.listed(things.map(TradeWords.title) + (money.map { ["the \(TradeWords.cash($0))"] } ?? []))
    }

    private func has(_ who: String, _ what: String) -> some View {
        (Text("\(who) ").bold() + Text(what))
            .scaledFont(16)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct TradeCannotFinishSheet: View {
    let model: ListingTradesModel
    let trade: ListingTradeDTO
    let words: String

    var body: some View {
        sheet("This trade can\u{2019}t be finished") {
            Text(words)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if trade.allows("call_off") {
                GhostButton(title: "Call off the trade") {
                    model.sheet = nil
                    model.ask(.callOff, trade, at: "card")
                }
                .accessibilityIdentifier("trade.callOff")
            }
            GhostButton(title: "Close") { model.sheet = nil }
        }
    }
}

@MainActor
private func sheet(_ title: String, @ViewBuilder content: () -> some View) -> some View {
    ScrollView {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(title)
                .scaledFont(21, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .padding(Spacing.s5)
    }
    .presentationDetentsFittingContentOnIPad([.medium, .large])
    .cardIdealHeight(520)
}
