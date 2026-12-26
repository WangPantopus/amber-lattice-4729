//
//  HandoverKept.swift
//  Pantopus
//
//  Reserved, and no card is held yet (`docs/product/deal-agent/17-review-screens.html`, 83A, and `15-promise-screens.html`, 58B): the
//  thing, its price and its day first, then the one step that is missing, and everything else as a quiet row. The one who sells reads
//  that it isn't paid. It never reads as if anything was.
//

import SwiftUI

extension HandoverModel {
    var title: String? {
        listing?.title ?? named
    }
}

struct HandoverKept: View {
    let model: HandoverModel
    let offer: ListingOfferDTO
    let kept: ItemReservation
    let places: HandoverPlaces
    @State private var showsOther = false

    /// "$230 · Delivered Saturday": the server's title, with the amount as the largest thing.
    private var price: String {
        guard let title = offer.view?.title else { return model.price }
        // "$230 delivered Saturday" for a buyer, "$230 · Collected Saturday" for a seller.
        var rest = title.hasPrefix(model.price)
            ? title.dropFirst(model.price.count).trimmingCharacters(in: CharacterSet(charactersIn: " \u{00B7}")) : ""
        // "$110 with pickup Monday" goes on as "Pickup Monday" on a line of its own.
        if rest.hasPrefix("with ") { rest.removeFirst(5) }
        return rest.isEmpty ? title : "\(model.price) · \(DealWords.capital(rest))"
    }

    /// In the server's words: "Hold it on your card before Saturday at 10 AM.", "Reserved for Jamie until Monday at 4 PM".
    private var words: (title: String?, line: String?) {
        kept.pay.map { ($0.line, nil) } ?? (kept.title, kept.line)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let said = model.said { HandoverSaid(words: said.words) }
            thing
            DealRowGroup(rows: offer.view?.rows ?? [], identifier: "handover.rows")
            if let money = offer.view?.money {
                DealOverline(text: "Only you see this")
                DealRowGroup(rows: money.rows, identifier: "handover.money")
            }
            if let words = DealTimes.note(zone: offer.view?.terms?.window?.zone, place: "the item") { DealNote(text: words) }
            quiet
            if let words = kept.whatHappens {
                VStack(alignment: .leading, spacing: 2) {
                    DealOverline(text: words.title)
                    DealNote(text: words.line)
                }
            }
        }
        .padding(.top, Spacing.s2)
        // One column: on a half folded Duo it keeps to one page.
        .readableColumnBesideFold()
    }

    private var thing: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ItemPicture(card: nil, url: model.listing?.mediaUrls?.first, isWide: true)
            DealBadgeLabel(badge: offer.badge)
            DealPrice(text: price)
            if let line = offer.view?.receives { DealNote(text: line).accessibilityIdentifier("handover.receives") }
            if let title = words.title {
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let line = words.line {
                Text(line)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            if let pay = kept.pay { HandoverHold(model: model, pay: pay, beforeHold: kept.beforeHold) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.none")
    }

    private var quiet: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let partner = model.partner {
                HandoverRow(
                    title: model.isSeller ? "Message \(model.partnerName ?? "the buyer")" : "Message the seller",
                    rests: false,
                    identifier: "handover.message"
                ) { places.onMessage(partner) }
                PlaceRowDivider()
            }
            if let other = kept.pay?.other {
                HandoverRow(title: other.label, isOpen: showsOther, rests: false, identifier: "handover.other") {
                    withAnimation(.easeInOut(duration: 0.2)) { showsOther.toggle() }
                }
                if showsOther { DealNote(text: other.line).padding(.bottom, Spacing.s2) }
                PlaceRowDivider()
            }
            if model.isSeller, let onSeeOffer = places.onSeeOffer {
                // "Mark it done" and "Withdraw acceptance" stand there.
                HandoverRow(
                    title: "See the offer", why: "Mark it done, or withdraw your yes.", rests: false, identifier: "handover.offer"
                ) { onSeeOffer(offer.id) }
                PlaceRowDivider()
            }
            // Pantopus held it once, and let it go: what it did can still be read.
            if !model.isSeller, offer.receipt != nil {
                HoldReceiptRow(offer: offer)
                PlaceRowDivider()
            }
            HandoverRow(title: "See the listing", rests: false, identifier: "handover.listing") { places.onLookAgain() }
            // What Pantopus did by itself can be read here, too.
            if !model.isSeller, offer.receipt != nil {
                PlaceRowDivider()
                HoldReceiptRow(offer: offer)
            }
            if !model.isSeller, let release = kept.cancel {
                PlaceRowDivider()
                HandoverRow(title: release.label, isDestructive: true, rests: model.rests, identifier: "handover.release") {
                    model.asksToRelease()
                }
            }
        }
    }
}
