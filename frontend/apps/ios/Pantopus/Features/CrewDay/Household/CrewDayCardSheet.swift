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

    private var terms: CrewDayCardTerms {
        model.cardTerms
    }

    private var isBusy: Bool {
        model.card.isWorking || terms.isReading
    }

    private var total: String? {
        // What is due where a payment waits: extras that are paid already aren't in it.
        (visit.pay?.totalCents ?? visit.agreement?.totalCents ?? visit.quote?.totalCents).map(CrewDayMoney.text)
    }

    var body: some View {
        CrewDaySheet(
            title: isDue ? "Pay with another card" : visit.isAskingCard ? "Try another card" : "Update your card",
            line: visit.yes == nil && terms.now == nil ? visit.agreement?.cardChangeText : nil,
            closes: terms.isShut ? "Close" : "Cancel",
            holdsWork: model.card.isChosen,
            isBusy: isBusy,
            onClose: model.close
        ) {
            if let words = model.card.walletNote { CrewDayWords(text: words, isQuiet: true) }
            CrewDayProblemNote(text: model.card.problem)
            if let card = terms.cardNow {
                CrewDayQuietLine(icon: .creditCard, text: "This visit now uses \(card).")
                    .accessibilityIdentifier("crewDay.card.now")
            }
            if terms.isShut {
                EmptyView()
            } else if terms.isOld {
                PrimaryButton(title: "Check again", isLoading: isBusy) { await model.readTerms() }
                    .accessibilityIdentifier("crewDay.card.again")
            } else if let now = terms.now, let yes = CrewDayYes(now) {
                asked(now, yes)
            } else {
                PrimaryButton(title: isDue ? "Pay \(total ?? "")" : "Choose a card", isLoading: isBusy) {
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
            PrimaryButton(title: isDue ? "Pay \(CrewDayMoney.text(terms.totalCents))" : "Use this card", isLoading: isBusy) {
                await model.changeCard(yes)
            }
            .accessibilityIdentifier("crewDay.card.use")
            CrewDayQuietButton(title: "Choose another card") { Task { await choose() } }
                .disabled(isBusy)
        } else {
            PrimaryButton(title: "Choose a card", isLoading: isBusy) { await choose() }
                .accessibilityIdentifier("crewDay.card.choose")
            CrewDayWords(text: "Nothing is held or charged yet. You say yes in the next step.", isQuiet: true)
        }
    }

    private func choose() async {
        await model.card.choose(visitId: visit.id) { model.sheet == .card && model.visit == visit && model.id == visit.id }
    }
}
