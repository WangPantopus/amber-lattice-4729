//
//  ListingOfferCards.swift
//  Pantopus
//
//  Above a listing, for whoever made an offer on it: the seller corrected something, said yes, or it is over
//  (`docs/product/deal-agent/12-eight-screens.html`, 32). Whether anybody else offered is never said.
//

import SwiftUI

struct ListingOfferCards: View {
    /// Open or accepted.
    let offer: ListingOfferDTO?
    /// Over, bought or not.
    let ended: ListingOfferDTO?
    let isForSale: Bool
    /// The one whose handover is under way, or ended a moment ago.
    var handover: ListingOfferDTO?
    var onHandover: (ListingOfferDTO) -> Void = { _ in }
    let onOpen: () -> Void
    let onMessage: () -> Void

    var body: some View {
        // One that was canceled doesn't stand over a new one.
        if let handover, offer == nil || offer?.id == handover.id, let now = handover.reservation?.now {
            place(HandoverCard(now: now, kept: handover.reservation, badge: handover.badge, isSeller: false) { onHandover(handover) })
        }
        // What the seller corrected is looked at first; else the handover says where it stands.
        if let offer, handover?.id != offer.id || offer.view?.outdated != nil, let card = card(offer) {
            place(card)
        } else if offer == nil, let ended, handover?.id != ended.id {
            over(ended)
        }
    }

    private func card(_ offer: ListingOfferDTO) -> DealCard? {
        let total = price(offer)
        let isAccepted = offer.status == "accepted"
        if let outdated = offer.view?.outdated {
            let yes = isAccepted ? "The seller said yes\(total.map { " to \($0)" } ?? ""). " : ""
            let changes = outdated.changes.map(\.line).joined(separator: ". ")
            return DealCard(
                title: "Look at your offer again",
                line: "\(yes)\(outdated.line) \(changes).",
                tone: .warning,
                opens: true,
                identifier: "listing.lookAgain",
                action: onOpen
            )
        }
        if isAccepted {
            return DealCard(
                title: total.map { "You agreed on \($0)" } ?? "The seller said yes",
                line: offer.reservation?.pay?.line ?? "See the day, the hour and what comes next.",
                // Green is for what is paid or done: where it stands says the rest.
                tone: .info,
                badge: offer.badge,
                opens: true,
                identifier: "listing.agreed",
                action: onOpen
            )
        }
        guard offer.status == "countered" else { return nil }
        return DealCard(
            title: "The seller asks for \(MyItemOfferModel.asked(offer)), all in.",
            line: "Look at it, and say yes or no.",
            tone: .info,
            opens: true,
            identifier: "listing.countered",
            action: onOpen
        )
    }

    @ViewBuilder
    private func over(_ offer: ListingOfferDTO) -> some View {
        if offer.status == "completed", let badge = offer.badge, !["paid", "completed"].contains(badge.key) {
            // The money went back, or somebody looks at it: it isn't simply theirs.
            place(DealCard(
                title: price(offer).map { "You agreed on \($0)" } ?? "This sale is over",
                badge: badge,
                opens: true,
                identifier: "listing.undone",
                action: onMessage
            ))
        } else if offer.status == "completed" {
            place(DealCard(
                title: "It\u{2019}s yours",
                line: price(offer).map { "You agreed on \($0). This sale is done." } ?? "This one is done.",
                tone: .good,
                opens: true,
                identifier: "listing.bought",
                action: onMessage
            ))
        } else if let words = endedWords(offer) {
            place(DealCard(title: words, line: isForSale ? "You can make a new one." : nil, identifier: "listing.offerEnded"))
        }
    }

    /// For a week, and not of one they took back themselves.
    private func endedWords(_ offer: ListingOfferDTO) -> String? {
        guard let at = DealTimes.date(offer.updatedAt ?? offer.createdAt), Date().timeIntervalSince(at) < 7 * 24 * 3600 else { return nil }
        let total = price(offer).map { "\($0) " } ?? ""
        return switch offer.status {
        case "declined": isForSale ? "The seller passed on your \(total)offer." : "This isn\u{2019}t for sale any more."
        case "expired": "Your \(total)offer ran out."
        default: nil
        }
    }

    private func price(_ offer: ListingOfferDTO) -> String? {
        (offer.view?.totalCents).flatMap { $0 > 0 ? DealMoney.text(cents: $0) : nil }
    }

    private func place(_ card: some View) -> some View {
        card
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s2)
    }
}

/// The seller's own listing after their yes: whom it is kept for, that it isn't paid, and the way to the rest.
struct SoldCard: View {
    let offer: ListingOfferDTO
    let onOpen: () -> Void

    var body: some View {
        if let kept = offer.reservation, let title = kept.title {
            DealCard(
                title: title,
                line: kept.line,
                tone: .warning,
                badge: offer.badge,
                opens: true,
                identifier: "listing.sold",
                action: onOpen
            )
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s4)
        }
    }
}

/// What a buyer discusses about this item, and that both like the same terms.
struct ListingTalkCard: View {
    let talk: ItemTalkItem
    let onOpen: () -> Void

    var body: some View {
        GigTalkCard(
            isLive: talk.isLive,
            isSettled: talk.state == "agreed",
            lead: talk.line,
            line: talk.statusLine,
            badge: talk.badge,
            identifier: "listing.talk",
            action: onOpen
        )
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s4)
    }
}
