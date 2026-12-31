//
//  TradeSides.swift
//  Pantopus
//
//  Both sides of a trade, from the reader: "You give" first, "You get" second. Money is only said, never moved.
//

import SwiftUI

struct TradePicture: View {
    let url: String?
    var size: CGFloat = 48

    var body: some View {
        AsyncImage(url: url.flatMap(URL.init(string:))) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Theme.Color.appSurfaceSunken
                .overlay(Icon(.package, size: 18, color: Theme.Color.appTextMuted))
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// One item: its picture, its name and what it asks. The other person's opens its own page.
struct TradeThingRow: View {
    let thing: TradeThingDTO
    var onOpen: (@MainActor (String) -> Void)?

    var body: some View {
        if let onOpen, thing.title != nil {
            Button { onOpen(thing.id) } label: { row(opens: true).contentShape(Rectangle()).pointerRowHover() }
                .buttonStyle(.plain)
                .accessibilityIdentifier("trade.thing.open")
        } else {
            row(opens: false)
        }
    }

    private func under(opens: Bool) -> String {
        [TradeWords.price(thing), opens ? "See photos and details" : ""]
            .filter { !$0.isEmpty }
            .joined(separator: " \u{00B7} ")
    }

    private func row(opens: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            TradePicture(url: thing.mediaUrl)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(TradeWords.title(thing))
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(under(opens: opens))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if opens { Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted) }
        }
    }
}

private struct TradeMoneyRow: View {
    let dollars: Double
    let line: String

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Icon(.dollarSign, size: 20, color: Theme.Color.success)
                .frame(width: 48, height: 48)
                .background(Theme.Color.successBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(TradeWords.cash(dollars))
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

struct TradeSides: View {
    let trade: ListingTradeDTO
    var onOpenItem: (@MainActor (String) -> Void)?

    var body: some View {
        let first = TradeWords.first(trade)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading("You give")
            ForEach(TradeWords.mine(trade)) { TradeThingRow(thing: $0) }
            if trade.isMine, let money = TradeWords.money(trade) {
                TradeMoneyRow(dollars: money, line: "You give it to \(first) when you meet. It doesn\u{2019}t go through Pantopus.")
            }
            HStack(spacing: Spacing.s2) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                Icon(.arrowRightLeft, size: 16, color: Theme.Color.appTextMuted)
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            .accessibilityHidden(true)
            heading("You get")
            ForEach(TradeWords.theirs(trade)) { TradeThingRow(thing: $0, onOpen: onOpenItem) }
            if !trade.isMine, let money = TradeWords.money(trade) {
                TradeMoneyRow(dollars: money, line: "\(first) gives it to you when you meet. It doesn\u{2019}t go through Pantopus.")
            }
        }
        .accessibilityIdentifier("trade.sides")
    }

    private func heading(_ words: String) -> some View {
        Text(words.uppercased())
            .scaledFont(12, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}
