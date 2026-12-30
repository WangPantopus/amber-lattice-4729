//
//  MailComposerRemaining.swift
//  Pantopus
//
//  "Sell what I have left": a mailer about one item with a count. The server lists what is left, in its own words, and says
//  before paying whether that can cover the mail; here it is chosen, and whether the mailer pauses once it is sold out.
//

import SwiftUI

extension MailCampaignComposerViewModel {
    /// The goal's key. The server lists its items beside the other goals, so an app from before it isn't offered it.
    static let sellRemaining = "sell_remaining"

    var remaining: MailComposerHelpDTO.Remaining? {
        guard let remaining = help?.remaining, !remaining.items.isEmpty else { return nil }
        return remaining
    }

    var isSellingRemaining: Bool {
        isChoosingItem || sellItemId != nil
    }

    var sellItem: MailComposerHelpDTO.Remaining.Item? {
        remaining?.items.first { $0.id == sellItemId }
    }

    /// Choosing it asks for the item; choosing it again takes it back.
    func toggleSellRemaining() {
        if isSellingRemaining {
            clearSellItem()
            goal = nil
            return
        }
        goal = nil
        isChoosingItem = true
        if isNote, !isEditingDraft { selectFormat("coupon") }
    }

    /// The mailer without its item again: what choosing it brought goes with it, words of their own stay.
    func clearSellItem() {
        isChoosingItem = false
        guard let id = sellItemId else { return }
        // One that sold out isn't in the list any more: its headline is known by its ending.
        let isGone = isSellItemGone
        sellItemId = nil
        let isListed = remaining?.items.contains { $0.headline == headline } == true
        if isListed || (isGone && headline.hasSuffix(", while it lasts")) { headline = "" }
        if orderTargetKey == "catalog_item:\(id)" {
            orderTargetKey = nil
            savedOrderTarget = nil
        }
        if ctaURL.contains(id) {
            ctaLabel = ""
            ctaURL = ""
        }
    }

    /// A draft's item that sold out or left the storefront since.
    var isSellItemGone: Bool {
        help != nil && sellItemId != nil && sellItem == nil
    }

    /// The mailer as it starts for one item: its words unless they wrote their own, and what it opens.
    func sell(_ item: MailComposerHelpDTO.Remaining.Item) {
        if trimmedHeadline.isEmpty || remaining?.items.contains(where: { $0.headline == headline }) == true { headline = item.headline }
        goal = Self.sellRemaining
        sellItemId = item.id
        hadSellItem = true
        segment = nil
        savedOrderTarget = MailCampaignInput.Offer.OrderTarget(type: "catalog_item", id: item.id)
        orderTargetKey = "catalog_item:\(item.id)"
        matchSellItemToFormat()
    }

    /// A postcard sells it at full price, with a button that opens it. A note isn't about an item.
    func matchSellItemToFormat() {
        if isNote {
            clearSellItem()
        } else if format == "postcard", let item = sellItem {
            ctaLabel = "Order now"
            ctaURL = item.url
        }
    }
}

/// "What do you have left?": the shop's counted items, the slowest first.
@MainActor
struct MailComposerRemainingItems: View {
    let viewModel: MailCampaignComposerViewModel

    var body: some View {
        if viewModel.isSellItemGone {
            MailOffersCard(identifier: "mailOffers.composer.itemGone") {
                Text(
                    viewModel.remaining == nil
                        ? "The item you chose may be sold out or off sale."
                        : "The item you chose isn\u{2019}t in this list now. It may be sold out or off sale. "
                        + "Choose another one, or go on without it."
                )
                .scaledFont(14)
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
                Button { viewModel.toggleSellRemaining() } label: {
                    Text("Go on without an item")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("mailOffers.composer.itemGone.goOn")
            }
        }
        if viewModel.isSellingRemaining, let remaining = viewModel.remaining {
            MailOffersCard(title: remaining.question, identifier: "mailOffers.composer.remaining") {
                VStack(spacing: Spacing.s0) {
                    ForEach(remaining.items) { item in
                        if item.id != remaining.items.first?.id { Divider() }
                        row(item)
                    }
                }
                Text("A coupon takes something off. A postcard sells it at full price.")
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func row(_ item: MailComposerHelpDTO.Remaining.Item) -> some View {
        let picked = viewModel.sellItemId == item.id
        return Button { viewModel.sell(item) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(picked ? .checkCircle : .circle, size: 20, color: picked ? Theme.Color.businessSolid : Theme.Color.appTextMuted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(item.line)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if let note = item.note {
                        Text(note)
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.warning)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(item.priceText)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityIdentifier("mailOffers.composer.remaining.\(item.id)")
    }
}

/// On the last step, for a mailer about an item.
@MainActor
struct MailComposerPauseSoldOut: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        MailOffersCard(identifier: "mailOffers.composer.pauseCard") {
            Toggle(isOn: $viewModel.pausesWhenSoldOut) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Pause when it\u{2019}s sold out")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Within about five minutes, no more reads are charged. You can resume once you have more.")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .tint(Theme.Color.businessSolid)
            .accessibilityIdentifier("mailOffers.composer.pauseSoldOut")
        }
    }
}
