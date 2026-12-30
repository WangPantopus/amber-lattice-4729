//
//  CrewDayCardSheet.swift
//  Pantopus
//
//  Another card for a visit. Where the server says what the card is asked for, choosing it and saying yes are two steps: its
//  sentence stands beside the button that sends the yes, once the card is there.
//

import SwiftUI

struct CrewDayCardSheet: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel

    private var isDue: Bool {
        visit.status == "payment_failed"
    }

    /// The page doesn't read itself again behind this sheet, so other terms come only after these were refused.
    private var terms: CrewDayYesTerms? {
        visit.yes?.card
    }

    /// The earlier hold is being let go: nothing to press until the bank has said so.
    private var waits: Bool {
        model.card.refusal == "HOLD_CHANGING"
    }

    private var total: String? {
        // What is due where a payment waits: extras that are paid already aren't in it.
        (visit.pay?.totalCents ?? visit.agreement?.totalCents ?? visit.quote?.totalCents).map(CrewDayMoney.text)
    }

    var body: some View {
        CrewDaySheet(
            title: isDue ? "Pay with another card" : visit.isAskingCard ? "Try another card" : "Update your card",
            line: visit.yes == nil ? visit.agreement?.cardChangeText : nil,
            closes: waits ? "Close" : "Cancel",
            holdsWork: model.card.isChosen,
            isBusy: model.card.isWorking,
            onClose: model.close
        ) {
            CrewDayProblemNote(text: model.card.problem)
            if waits {
                EmptyView()
            } else if let terms, let yes = CrewDayYes(terms) {
                asked(terms, yes)
            } else {
                PrimaryButton(title: isDue ? "Pay \(total ?? "")" : "Choose a card", isLoading: model.card.isWorking) {
                    await model.changeCard(nil)
                }
                .accessibilityIdentifier("crewDay.card.choose")
            }
        }
    }

    @ViewBuilder
    private func asked(_ terms: CrewDayYesTerms, _ yes: CrewDayYes) -> some View {
        if model.card.isChosen {
            CrewDayQuietLine(icon: .creditCard, text: "Your new card is ready. It's saved for this visit only.")
        }
        Text(terms.text)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("crewDay.card.terms")
        if model.card.isChosen {
            PrimaryButton(title: isDue ? "Pay \(CrewDayMoney.text(terms.totalCents))" : "Use this card", isLoading: model.card.isWorking) {
                await model.changeCard(yes)
            }
            .accessibilityIdentifier("crewDay.card.use")
            CrewDayQuietButton(title: "Choose another card") { Task { await model.card.choose(visitId: visit.id) } }
                .disabled(model.card.isWorking)
        } else {
            PrimaryButton(title: "Choose a card", isLoading: model.card.isWorking) { await model.card.choose(visitId: visit.id) }
                .accessibilityIdentifier("crewDay.card.choose")
            CrewDayWords(text: "Nothing is held or charged yet. You say yes in the next step.", isQuiet: true)
        }
    }
}
