//
//  TradeRows.swift
//  Pantopus
//
//  The trades offered for my item, below the offers of money: the kept one first.
//

import SwiftUI

/// Above the offers of money: who an agreed trade keeps the item for, whether they asked for it or get it for something
/// of theirs.
struct TradeKeptFor: View {
    let trade: ListingTradeDTO

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s1) {
            Icon(.lock, size: 16, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            DealNote(text: "Kept for \(TradeWords.first(trade)).")
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("itemOffers.keptFor")
    }
}

/// The no and the yes of a trade: side by side, and at the largest text one above the other, the yes first, as drawn.
struct TradeAnswers<No: View, Yes: View>: View {
    let isStacked: Bool
    @ViewBuilder var no: No
    @ViewBuilder var yes: Yes

    var body: some View {
        if isStacked {
            VStack(spacing: Spacing.s2) {
                yes
                no
            }
        } else {
            HStack(spacing: Spacing.s2) {
                no
                yes
            }
        }
    }
}

struct TradeRows: View {
    let model: ListingTradesModel
    /// Draws one trade alone, under the heading it opens: for a list that has a row for each.
    var only: String?
    /// The one that stands open beside the list.
    var openedId: String?
    /// Opens a trade, where the list does that itself.
    var onLook: (@MainActor (String) -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let rows = model.rows
        let kept = rows.filter { $0.status == "accepted" }
        let waiting = rows.filter { $0.status != "accepted" }
        if !kept.isEmpty {
            if only == nil || only == kept.first?.id { DealOverline(text: "Kept for") }
            ForEach(kept.filter { only == nil || only == $0.id }) { row($0, keptFor: nil) }
        }
        if !waiting.isEmpty {
            if !kept.isEmpty, only == nil || only == waiting.first?.id { DealOverline(text: "Still waiting for your answer") }
            ForEach(waiting.filter { only == nil || only == $0.id }) { row($0, keptFor: kept.first.map(TradeWords.first)) }
        }
    }

    /// `keptFor`: who the item is kept for by another trade.
    private func row(_ trade: ListingTradeDTO, keptFor: String?) -> some View {
        let isKept = trade.status == "accepted"
        let target = trade.targetListing
        let blocked = !isKept && !target.isOnSale
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s3) {
                TradeFace(trade: trade, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(TradeWords.name(trade))
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(isKept && trade.respondedAt != nil ? "Accepted \(TradeWords.day(trade.respondedAt))"
                        : TradeWords.ago(trade.createdAt))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                chip
            }
            HStack(spacing: Spacing.s2) {
                ForEach(trade.offeredListings.prefix(3)) { TradePicture(url: $0.mediaUrl, size: 40) }
                if let money = TradeWords.money(trade) {
                    Text("+ \(TradeWords.cash(money))")
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.success)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s1)
                        .background(Theme.Color.successBg)
                        .clipShape(Capsule())
                }
                Icon(.arrowRightLeft, size: 16, color: Theme.Color.appTextMuted)
                TradePicture(url: target.mediaUrl, size: 40)
            }
            .accessibilityHidden(true)
            Text("\(TradeWords.offered(trade)) for your \(TradeWords.title(target))")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let message = trade.message, !message.isEmpty, !isKept {
                Text("\u{201C}\(message)\u{201D}")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
            }
            if blocked {
                Text("You can\u{2019}t accept this while \(TradeWords.the(target)) "
                    + (keptFor.map { "is kept for \($0)." } ?? "isn\u{2019}t on sale."))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }
            TradeAnswers(isStacked: typeSize.isAccessibilitySize) {
                if !isKept, trade.allows("decline") {
                    GhostButton(
                        title: "Decline",
                        isLoading: model.busyId == trade.id && model.responding == .decline,
                        isEnabled: model.busyId == nil
                    ) { model.ask(.decline, trade, at: "row") }
                        .asksAboutTrade(model, .decline, trade, at: "row")
                        .accessibilityIdentifier("trade.rowDecline")
                }
            } yes: {
                if isKept {
                    GhostButton(title: "See this trade") { look(trade.id) }
                        .accessibilityIdentifier("trade.look")
                } else if !blocked {
                    PrimaryButton(title: "Look at it") { look(trade.id) }
                        .accessibilityIdentifier("trade.look")
                }
            }
        }
        .dealBox()
        .overlay {
            if openedId == trade.id {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.primary600, lineWidth: 2)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trade.row")
    }

    private func look(_ id: String) {
        if let onLook { onLook(id) } else { model.looking = TradeLook(id: id) }
    }

    private var chip: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.arrowRightLeft, size: 13, color: Theme.Color.primaryInk)
            Text("Trade")
                .scaledFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.primary50)
        .clipShape(Capsule())
    }
}
