//
//  ItemTrades.swift
//  Pantopus
//
//  What trading adds to an item's page: the seller's wish, the reader's trade, the way to offer one, and the pages
//  those open.
//

import SwiftUI

extension ListingDTO {
    /// Somebody else may offer a trade for it now.
    var takesTrades: Bool {
        openToTrades == true && isWanted != true && status == "active"
    }
}

struct ItemTradeCards: View {
    let model: ListingTradesModel
    let listing: ListingDTO?
    /// An offer of money is already there, or its sheet has no switch: the way to a trade is a button of its own.
    let needsButton: Bool
    var onOtherOffers: (@MainActor () -> Void)?
    var onOpenItem: (@MainActor (String) -> Void)?
    let onOfferTrade: @MainActor () -> Void

    private var wish: String? {
        guard listing?.openToTrades == true, listing?.isWanted != true,
              let words = listing?.tradePreferences, !words.isEmpty else { return nil }
        let first = listing?.creator?.resolvedDisplayName?.split(separator: " ").first
        return "\(first.map { "\($0) would like:" } ?? "Would like:") \(words)"
    }

    private var offersButton: Bool {
        guard needsButton, listing?.takesTrades == true else { return false }
        return model.cardTrade.map { $0.status != "proposed" && $0.status != "accepted" } ?? true
    }

    var body: some View {
        if wish != nil || model.cardTrade != nil || offersButton {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let wish {
                    Text(wish)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("trade.wish")
                }
                TradeCard(model: model, onOtherOffers: onOtherOffers, onOpenItem: onOpenItem)
                if offersButton {
                    GhostButton(title: "Offer a trade") { onOfferTrade() }
                        .accessibilityIdentifier("trade.offer")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s4)
        }
    }
}

/// Reads the trades beside the listing, tells the page what they change, and opens what they lead to.
struct TradesOnItem: ViewModifier {
    @Bindable var model: ListingTradesModel
    let listing: ListingDetailViewModel
    @Binding var isOffering: Bool
    let places: TradePlaces
    let onSaid: @MainActor (String, ToastKind) -> Void

    func body(content: Content) -> some View {
        content
            .task {
                model.onSaid = { words, isError in onSaid(words, isError ? .error : .success) }
                model.onChanged = { await listing.refresh() }
                await model.read()
                tell()
            }
            .onChange(of: listing.rawListing?.status) { _, _ in Task { await model.read() } }
            .onChange(of: model.trades) { _, _ in tell() }
            .navigationDestination(item: $model.looking) { look in
                TradeWholeView(model: model, tradeId: look.id, places: places) { model.looking = nil }
                    .readableColumn()
                    .pushedPage(look)
            }
            .sheet(isPresented: $isOffering) {
                if let target = listing.rawListing {
                    TradeOfferSheet(
                        target: target,
                        onSent: { words in
                            isOffering = false
                            onSaid(words, .success)
                            Task { await model.read() }
                        },
                        onClose: { isOffering = false }
                    )
                }
            }
    }

    private func tell() {
        listing.tradesRead(with: model.accepted.map(TradeWords.first), waiting: model.rows.count)
    }
}
