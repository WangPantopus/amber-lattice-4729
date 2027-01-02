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
            if trade.swap?.saidByThem == true, trade.swap?.saidByMe != true {
                asked(trade)
            } else if trade.swap?.saidByMe == true {
                waiting(trade)
            } else {
                agreed(trade)
            }
        case "completed":
            done(trade)
        case "proposed" where !trade.isMine:
            box(
                "\(first) offers a trade",
                icon: .arrowRightLeft,
                line: "\(TradeWords.offered(trade)) for your \(TradeWords.title(target))"
            ) {
                PrimaryButton(title: "Look at it") { model.looking = TradeLook(id: trade.id) }
                    .accessibilityIdentifier("trade.look")
            }
        case "proposed":
            let lost = !target.isOnSale
            let short = !lost && trade.offeredListings.contains { !$0.isOnSale }
            if lost {
                box(
                    "\(TradeWords.capital(TradeWords.the(target))) \(target.status == "sold" ? "is sold" : "isn\u{2019}t on sale now")",
                    icon: .alertTriangle,
                    line: "\(first) can\u{2019}t accept your offer now. "
                        + "If \(TradeWords.the(target)) comes back on sale, they could. \(still)",
                    warn: true
                ) { takeBack(trade) }
            } else if short {
                box(
                    "Something you offered isn\u{2019}t on sale",
                    icon: .alertTriangle,
                    line: "\(first) can\u{2019}t accept this offer now.",
                    warn: true
                ) {
                    TradeSides(trade: trade)
                    takeBack(trade)
                }
            } else {
                box(
                    "You offered a trade",
                    icon: .arrowRightLeft,
                    line: "Waiting for \(first) \u{00B7} \(TradeWords.day(trade.createdAt))"
                ) {
                    TradeSides(trade: trade)
                    takeBack(trade)
                }
            }
        default:
            ended(trade, given: given, still: still)
        }
    }

    /// Declined, ran out, or called off.
    @ViewBuilder
    private func ended(_ trade: ListingTradeDTO, given: [String], still: String) -> some View {
        let first = TradeWords.first(trade)
        let target = trade.targetListing
        if trade.status == "declined" {
            box(
                "\(first) said no to this trade",
                icon: .x,
                line: still.isEmpty ? "You can offer something else, or money."
                    : "\(still) You can offer something else, or money."
            ) { EmptyView() }
        } else if trade.ended == "no_answer" {
            box(
                "Your trade offer ended",
                icon: .clock,
                line: "\(first) didn\u{2019}t answer within 7 days. \(still)"
            ) { EmptyView() }
        } else if trade.isMine, target.isSoldByTrade {
            let mark = given.isEmpty ? "" : " If you did swap, mark your \(TradeWords.listed(given)) as sold too."
            box(
                "This trade has ended",
                icon: .undo2,
                line: "\(first) marked \(TradeWords.the(target)) as sold.\(mark)"
            ) {
                EmptyView()
            }
        } else {
            box("This trade was called off", icon: .undo2, line: TradeWords.onSaleAgain(trade)) { EmptyView() }
        }
    }

    /// The yes to the trade, before either says "swapped".
    private func agreed(_ trade: ListingTradeDTO) -> some View {
        let first = TradeWords.first(trade)
        return box(
            trade.isMine ? "\(first) said yes to your trade" : "You and \(first) have a trade",
            icon: .checkCircle,
            line: "Everything here is off sale and kept.",
            kept: true
        ) {
            TradeSides(trade: trade)
            rule
            note("Next: agree in a message where and when to meet. A public place is a good idea.", icon: .messageCircle)
            heldActions(trade)
        }
    }

    /// The other one said they swapped.
    private func asked(_ trade: ListingTradeDTO) -> some View {
        let day = TradeWords.day(trade.swap?.saidAt)
        let says = "\(TradeWords.first(trade)) says you did"
        return box(
            "Did you two swap?",
            icon: .checkCircle,
            line: day.isEmpty ? says : "\(says) \u{00B7} \(day)",
            kept: true
        ) {
            TradeSides(trade: trade)
            rule
            note("Yes finishes the trade. Everything in it is marked sold, and it can\u{2019}t be opened again.")
            ends(trade)
            if trade.allows("say_swapped") {
                PrimaryButton(title: "Yes, we\u{2019}ve swapped", isLoading: model.busyId == trade.id) {
                    await model.swapped(trade, "yes")
                }
                .accessibilityIdentifier("trade.swap.yes")
            }
            if trade.allows("say_not_yet") {
                GhostButton(title: "Not yet") { await model.swapped(trade, "not_yet") }
                    .accessibilityIdentifier("trade.swap.notYet")
            }
            heldActions(trade)
        }
    }

    private func waiting(_ trade: ListingTradeDTO) -> some View {
        let day = TradeWords.day(trade.swap?.saidAt)
        let words = "Waiting for \(TradeWords.first(trade)) to say so too"
        return box(
            "You said that you swapped",
            icon: .clock,
            line: day.isEmpty ? words : "\(words) \u{00B7} \(day)"
        ) {
            TradeSides(trade: trade)
            rule
            note("Everything here stays off sale and kept until then.", icon: .lock)
            ends(trade)
            if trade.allows("take_back_swapped") {
                GhostButton(title: "Take it back", isLoading: model.busyId == trade.id) {
                    await model.swapped(trade, "take_back")
                }
                .accessibilityIdentifier("trade.swap.takeBack")
            }
            heldActions(trade)
        }
    }

    @ViewBuilder
    private func heldActions(_ trade: ListingTradeDTO) -> some View {
        // Either party can own the listing on screen, even after one of them has confirmed.
        if let onOtherOffers {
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

    /// The date it ends by itself, on both waiting cards.
    @ViewBuilder
    private func ends(_ trade: ListingTradeDTO) -> some View {
        if let date = trade.swap?.endsAt {
            let words = "Without an answer by \(TradeWords.day(date)), it counts as swapped, and everything in it is marked sold."
            note(words, icon: .clock)
                .accessibilityIdentifier("trade.endsAt")
        }
    }

    /// A line under the two sides, with its drawn icon.
    private func note(_ words: String, icon: PantopusIcon? = nil) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            if let icon {
                Icon(icon, size: 16, color: Theme.Color.appTextSecondary)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
            Text(words)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var rule: some View {
        Rectangle().fill(Theme.Color.appBorder).frame(height: 1).accessibilityHidden(true)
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
        icon: PantopusIcon,
        line: String,
        warn: Bool = false,
        kept: Bool = false,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(icon, size: 20, color: warn ? Theme.Color.warning : Theme.Color.primary600)
                    .frame(width: 44, height: 44)
                    .background(warn ? Theme.Color.warningBg : Theme.Color.primary50)
                    .clipShape(Circle())
                    .accessibilityHidden(true)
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
                Spacer(minLength: 0)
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

// MARK: - Finished

private extension TradeCard {
    @ViewBuilder
    func done(_ trade: ListingTradeDTO) -> some View {
        if TradeWords.endedAlone(trade) {
            countsAsSwapped(trade)
        } else {
            swappedByBoth(trade)
        }
    }

    private func swappedByBoth(_ trade: ListingTradeDTO) -> some View {
        let first = TradeWords.first(trade)
        let day = TradeWords.day(trade.completedAt ?? trade.respondedAt)
        let reviewed = trade.reviewedByMe == true
        return box(
            reviewed ? "You traded this with \(first)" : "This trade is done",
            icon: reviewed ? .arrowRightLeft : .check,
            line: reviewed ? day : "You both said so \u{00B7} \(day)"
        ) {
            TradeSides(trade: trade, isDone: true)
            if reviewed { note("Your review of \(first) is in.", icon: .check) }
            if trade.allows("review") {
                PrimaryButton(title: "Leave a review of \(first)") { model.writeReview(trade) }
                    .accessibilityIdentifier("trade.review")
            }
        }
    }

    /// The 7-day end: no reviews, and my own sold item on this page can go back on sale.
    private func countsAsSwapped(_ trade: ListingTradeDTO) -> some View {
        let day = TradeWords.day(trade.completedAt ?? trade.respondedAt)
        let own = TradeWords.mine(trade).first { $0.id == model.listingId && $0.isSoldByTrade }
        return box(
            "This counts as swapped",
            icon: .arrowRightLeft,
            line: "\(TradeWords.aloneLine(trade)) \u{00B7} \(day)"
        ) {
            TradeSides(trade: trade, onOpenItem: onOpenItem, isDone: true, ownPagesBut: model.listingId)
            rule
            note(TradeWords.aloneWhy(trade), icon: .star)
                .accessibilityIdentifier("trade.endedAlone")
            if let own {
                note("Didn\u{2019}t swap after all? Then you can sell your \(TradeWords.title(own)) again.")
                GhostButton(title: "Put it back on sale", isLoading: model.busyId == trade.id) {
                    model.ask(.putBack, trade, at: "card")
                }
                .asksAboutTrade(model, .putBack, trade, at: "card")
                .accessibilityIdentifier("trade.putBack")
            }
        }
    }
}
