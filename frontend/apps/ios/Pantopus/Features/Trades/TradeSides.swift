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

/// A picture beside its words, and above them at the largest text sizes, as drawn.
struct TradeRowLayout<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder var content: Content

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s3))
        layout { content }
    }
}

/// One item: its picture, its name and what it asks. The other person's opens its own page.
struct TradeThingRow: View {
    let thing: TradeThingDTO
    /// The trade is finished.
    var isDone = false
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
        // Put back on sale since, it says what it asks again.
        if isDone, thing.status == "sold" { return "Marked sold" }
        return [TradeWords.price(thing), opens ? "See photos and details" : ""]
            .filter { !$0.isEmpty }
            .joined(separator: " \u{00B7} ")
    }

    private func row(opens: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            TradeRowLayout {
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
            }
            if opens { Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted) }
        }
    }
}

private struct TradeMoneyRow: View {
    let dollars: Double
    let line: String

    var body: some View {
        TradeRowLayout {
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
    /// Finished: what each gave and got.
    var isDone = false
    /// Ended by itself: my own things open their pages (they can be put back on sale there), but for the page's own item.
    var ownPagesBut: String?

    var body: some View {
        let first = TradeWords.first(trade)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading(isDone ? "You gave" : "You give")
            ForEach(TradeWords.mine(trade)) { thing in
                let opens = ownPagesBut != nil && ownPagesBut != thing.id
                TradeThingRow(thing: thing, isDone: isDone, onOpen: opens ? onOpenItem : nil)
            }
            if trade.isMine, let money = TradeWords.money(trade) {
                TradeMoneyRow(dollars: money, line: said("You give it to \(first) when you meet."))
            }
            HStack(spacing: Spacing.s2) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                Icon(.arrowRightLeft, size: 16, color: Theme.Color.appTextMuted)
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            .accessibilityHidden(true)
            heading(isDone ? "You got" : "You get")
            ForEach(TradeWords.theirs(trade)) { TradeThingRow(thing: $0, isDone: isDone, onOpen: isDone ? nil : onOpenItem) }
            if !trade.isMine, let money = TradeWords.money(trade) {
                TradeMoneyRow(dollars: money, line: said("\(first) gives it to you when you meet."))
            }
        }
        .accessibilityIdentifier("trade.sides")
    }

    /// Under the money: who hands it over, or that it was theirs to settle.
    private func said(_ who: String) -> String {
        isDone ? "Settled between you two" : "\(who) It doesn\u{2019}t go through Pantopus."
    }

    private func heading(_ words: String) -> some View {
        Text(words.uppercased())
            .scaledFont(12, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}
