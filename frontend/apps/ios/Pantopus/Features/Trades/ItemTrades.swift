//
//  ItemTrades.swift
//  Pantopus
//
//  What trading adds to an item's page: the seller's wish, the reader's trade, the way to offer one, and the pages
//  those open.
//

import SwiftUI

/// What an accepted trade puts in the item page's dock, for its two.
struct ListingTradeDock: Equatable {
    let first: String
    /// "We've swapped" may be said, and nobody has.
    let canSay: Bool
    /// The other one said it: the answer is on the card, and "Message" is the quiet one.
    let isAsked: Bool
    /// Their account may be gone: then nobody is left to write to.
    let isGone: Bool

    @MainActor
    init(_ trade: ListingTradeDTO) {
        first = TradeWords.first(trade)
        isGone = trade.otherPerson?.personId == nil
        isAsked = trade.swap?.saidByThem == true && trade.swap?.saidByMe != true
        canSay = !isAsked && trade.allows("say_swapped")
    }

    var dock: ContentDetailDock {
        let message = ContentDetailDockButton(label: isGone ? "Message" : "Message \(first)", icon: .send, enabled: !isGone)
        // The quiet button can't be drawn switched off, so with nobody to write to it is the main one.
        if isAsked { return isGone ? ContentDetailDock(primary: message) : ContentDetailDock(only: message) }
        guard canSay else { return ContentDetailDock(primary: message) }
        return ContentDetailDock(
            secondary: ContentDetailDockButton(label: "We\u{2019}ve swapped"), primary: message, primaryLeads: true
        )
    }
}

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
        // Only while the reader can still offer, and has no trade card that says more.
        guard listing?.takesTrades == true, model.isRead, model.cardTrade == nil,
              let words = listing?.tradePreferences, !words.isEmpty else { return nil }
        let first = TradeWords.known(listing?.creator)?.split(separator: " ").first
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
                TradeWholeView(model: model, tradeId: look.id) { model.looking = nil }
                    .readableColumn()
                    .pushedPage(look)
            }
            .sheet(item: $model.sheet) { asked in
                switch asked {
                case let .bothHave(id):
                    if let trade = model.trade(id) { TradeBothHaveSheet(model: model, trade: trade) }
                case let .cannotFinish(id, words):
                    if let trade = model.trade(id) { TradeCannotFinishSheet(model: model, trade: trade, words: words) }
                }
            }
            .sheet(item: $model.review) { target in
                TransactionReviewSheetView(
                    target: target,
                    onSubmit: { await TransactionReviewSender.send($0, about: target) },
                    onClose: {
                        model.review = nil
                        Task { await model.read() }
                    }
                )
                .presentationDetentsFittingContentOnIPad([.medium, .large])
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
        listing.tradesRead(model.accepted.map(ListingTradeDock.init), waiting: model.rows.count)
    }
}
