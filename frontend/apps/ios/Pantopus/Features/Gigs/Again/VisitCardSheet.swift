//
//  VisitCardSheet.swift
//  Pantopus
//
//  Which of their cards a private visit is held on: the saved ones, and the way to add one that Payments has too. It closes once
//  the card is chosen, or once the money was asked for; a card that won't do leaves the person here, with the reason.
//

import SwiftUI

struct VisitCardSheet: View {
    /// Why another one is chosen, where something is wrong with the last.
    var title: String?
    var refusal: String?
    /// It can't do it: it isn't offered again.
    var without: String?
    var chosen: String?
    /// What is known of their cards already: until when each is good, and when it is held.
    var known: [VisitCard] = []
    /// "Use this card", "Hold $65 and book Sam".
    let button: (VisitCard) -> String
    /// What the button leads to with this card, where it asks for the money.
    var held: ((VisitCard) -> String)?
    var isBusy = false
    var isOpen = true
    let onUse: (VisitCard) -> Void
    let onClose: () -> Void
    @State private var saved = GigPriceStepModel(api: .shared)
    @State private var picked: String?

    private var offered: [PaymentMethodDTO] {
        saved.cards.filter { $0.id != without }
    }

    private var card: PaymentMethodDTO? {
        offered.first { $0.id == (picked ?? chosen) } ?? offered.first
    }

    var body: some View {
        VisitAnswerFrame(
            title: "Choose a card",
            refusal: refusal,
            send: act,
            why: isBusy ? VisitMoneyWords.takesSeconds : nil,
            isTouched: false,
            identifier: "visitCard",
            onClose: onClose
        ) {
            if let title, refusal == nil { DealCard(title: title, tone: .warning, identifier: "visitCard.why") }
            ForEach(offered) { one in
                DealCard(
                    title: VisitMoneyWords.name(of: one),
                    line: PaymentsViewModel.uiMethod(from: one).subtext,
                    isChosen: one.id == card?.id,
                    isChoice: true,
                    identifier: "visitCard.\(one.cardLast4 ?? one.id)"
                ) { if !isBusy { picked = one.id } }
            }
            if offered.isEmpty {
                DealNote(text: saved.isLoadingCards ? "Loading your cards…" : none)
            } else {
                DealQuietButton(act: add, rests: isBusy || saved.isAddingCard, leads: true)
            }
            if let card, let held { DealNote(text: held(details(card))).accessibilityIdentifier("visitCard.held") }
            DealNote(text: VisitMoneyWords.bankWantsYou).accessibilityIdentifier("visitCard.limit")
            if let problem = saved.cardError {
                DealCard(title: problem, tone: .warning, identifier: "visitCard.problem")
                DealQuietButton(
                    act: DealAct(title: "Try again", identifier: "visitCard.retry") { Task { await saved.loadCards() } },
                    rests: saved.isLoadingCards,
                    leads: true
                )
            }
        }
        .task { await saved.loadCards() }
    }

    private var none: String {
        without == nil ? "You have no card here yet." : "You have no other card here yet."
    }

    /// Without a card to use, adding one is the button.
    private var act: DealAct {
        guard let card else {
            var first = add
            first.isEnabled = isOpen && !saved.isLoadingCards && NetworkMonitor.shared.isOnline
            return first
        }
        return DealAct(
            title: button(details(card)),
            isEnabled: isOpen && !saved.isAddingCard && NetworkMonitor.shared.isOnline,
            isBusy: isBusy,
            identifier: "visitCard.use"
        ) { onUse(details(card)) }
    }

    private func details(_ card: PaymentMethodDTO) -> VisitCard {
        known.first { $0.id == card.id }
            ?? VisitCard(id: card.id, name: VisitMoneyWords.name(of: card), expired: false, heldAtOnceUntil: nil, goodUntil: nil)
    }

    private var add: DealAct {
        DealAct(title: "Add a card", isBusy: saved.isAddingCard, identifier: "visitCard.add") {
            Task { if let added = await saved.addCard() { picked = added } }
        }
    }
}
