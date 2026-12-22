//
//  StorefrontCheckoutSheet+GiftCard.swift
//  Pantopus
//
//  Paying with a business's gift card in "Your bag" (Phase C1): the ones on the person's account, or a code typed here.
//  Drawn only while the server says gift cards are on for them.
//

import SwiftUI

extension StorefrontCheckoutModel {
    /// The cards that can pay here, once the server says gift cards are on.
    func readGiftCards() async {
        let answer: MyGiftCardsResponse? = try? await StorefrontAPI.send(GiftCardEndpoints.mine(), api: api)
        guard let answer else { return }
        giftCards = answer.giftCards.filter { $0.business.id == businessId && $0.status == .active && $0.balanceCents > 0 }
    }

    /// Nil takes it off.
    func useGiftCard(_ id: String?) {
        giftCardProblem = nil
        bags.setGiftCard(id, businessId: businessId)
        changed(after: .zero)
    }

    /// A code goes on the account first, then on this order; one for another business waits under Rewards.
    func addGiftCard(code: String) async -> Bool {
        guard !isAddingGiftCard else { return false }
        isAddingGiftCard = true
        giftCardProblem = nil
        defer { isAddingGiftCard = false }
        switch await GiftCardClaim.add(code, api: api) {
        case let .added(card) where card.business.id != businessId:
            giftCardProblem = "That gift card is for \(card.business.name). It's in Orders, bookings & rewards, under Rewards."
            return true
        case let .added(card) where card.balanceCents <= 0:
            giftCardProblem = "There's nothing left on that gift card."
            return true
        case let .added(card):
            giftCards = [card] + giftCards.filter { $0.id != card.id }
            useGiftCard(card.id)
            return true
        case let .refused(words):
            giftCardProblem = words
            return false
        }
    }

    /// What the price says of the card: one that can't pay comes off, and the sentence says why.
    func takeGiftCard(_ answer: StorefrontPreviewDTO) {
        guard answer.offersGiftCards else {
            // Off for this person now: an order that still named one would be refused.
            if bag?.giftCardId != nil, mode == .prepaid { bags.setGiftCard(nil, businessId: businessId) }
            return
        }
        if !askedForGiftCards {
            askedForGiftCards = true
            Task { await readGiftCards() }
        }
        if bag?.giftCardId != nil, mode == .prepaid, let card = answer.giftCard, !card.applied {
            bags.setGiftCard(nil, businessId: businessId)
            notice = card.error ?? "That gift card can't be used on this order."
            // What is on it changed since the list was read: one with nothing left isn't offered again.
            Task { await readGiftCards() }
        }
    }
}

extension StorefrontCheckoutSheet {
    @ViewBuilder
    func giftCard(_: StorefrontBag) -> some View {
        if model.preview?.offersGiftCards == true, model.mode == .prepaid {
            if let used = model.preview?.giftCard, used.applied {
                couponRow(
                    icon: .gift,
                    title: "Gift card \(Self.ending(used.last4))",
                    sub: used.remainingCents == 0
                        ? "This order uses up what's on it"
                        : used.remainingText.map { "\($0) left on it after this order" },
                    button: "Remove"
                ) { model.useGiftCard(nil) }
                    .accessibilityIdentifier("checkout.giftCard.on")
            } else {
                ForEach(model.giftCards.prefix(3)) { card in
                    couponRow(
                        icon: .gift,
                        title: "Gift card \(Self.ending(card.last4))",
                        sub: "\(card.balanceText) on it",
                        button: "Use it"
                    ) { model.useGiftCard(card.id) }
                        .accessibilityIdentifier("checkout.giftCard.offer")
                }
                if typesGiftCode {
                    GiftCardCodeField(problem: model.giftCardProblem, isAdding: model.isAddingGiftCard) { code in
                        let added = await model.addGiftCard(code: code)
                        if added, model.giftCardProblem == nil { typesGiftCode = false }
                        return added
                    }
                } else {
                    Button { typesGiftCode = true } label: {
                        HStack(spacing: Spacing.s2) {
                            Icon(.gift, size: 15, color: Theme.Color.business)
                            Text("Enter a gift card code")
                                .scaledFont(13.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.business)
                        }
                        .pointerHighlight(outset: 6)
                        .hitArea(horizontal: 6, vertical: 12)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("checkout.giftCard.enter")
                }
            }
        }
    }

    static func ending(_ last4: String?) -> String {
        last4.map { "ending \($0)" } ?? ""
    }
}
