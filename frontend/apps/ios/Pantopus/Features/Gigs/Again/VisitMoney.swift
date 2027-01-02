//
//  VisitMoney.swift
//  Pantopus
//
//  The money of a private visit with a price, as rows: the server's sums for both of the two, and the card for who pays.
//

import SwiftUI

/// What one pays, what Pantopus keeps of it and what the other gets, as the server worked it out.
struct VisitSumRows: View {
    let sums: VisitSums
    /// The other one of the two.
    let other: String
    let isHelpers: Bool

    var body: some View {
        DealRow(label: isHelpers ? "\(other) pays" : "You pay", value: VisitWords.price(sums.total), identifier: "visit.total")
        PlaceRowDivider()
        DealRow(
            label: sums.isRepeat == true ? "Repeat fee" : "Pantopus fee",
            value: VisitWords.price(sums.fee),
            note: "Out of the price.",
            identifier: "visit.fee"
        )
        PlaceRowDivider()
        DealRow(
            label: isHelpers ? "You get" : "\(other) gets",
            value: VisitWords.price(sums.helperGets),
            identifier: "visit.helperGets"
        )
    }
}

/// The money of a request while it waits: the sums for both, the card and when it is held for who pays.
struct VisitMoneyRows: View {
    let request: VisitRequest
    let card: VisitCard?
    /// Nil: the card can't be another one now.
    var onCard: (() -> Void)?

    var body: some View {
        if let sums = request.sums, request.isWaiting {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VisitSumRows(sums: sums, other: request.otherName, isHelpers: request.isHelpers)
                if !request.isHelpers {
                    if request.state != "holding" {
                        PlaceRowDivider()
                        DealRow(label: "Held now", value: "$0", identifier: "visit.heldNow")
                    }
                    PlaceRowDivider()
                    DealRow(
                        label: "Card",
                        value: card?.name ?? "None",
                        opens: onCard != nil,
                        identifier: "visit.card",
                        action: onCard
                    )
                }
            }
            if let held { DealNote(text: held).accessibilityIdentifier("visit.held") }
        }
    }

    /// Nothing is said to be held on a card that has expired, ends before the visit, or is gone.
    private var canPay: Bool {
        guard let card, card.expired != true else { return false }
        return VisitMoneyWords.lasts(card, for: request.agreedTime.terms)
    }

    /// What follows for the money from the next yes.
    private var held: String? {
        let terms = request.agreedTime.terms
        if request.isHelpers { return request.isAgreed ? nil : VisitMoneyWords.setOffLater }
        switch request.state {
        case "asked" where canPay: return VisitMoneyWords.held(terms, on: card, .yes("\(request.otherName) says yes"))
        case "suggested" where canPay: return VisitMoneyWords.held(terms, on: card, .yes("you say yes"))
        case "unpaid": return request.needsAnotherCard ? nil : VisitMoneyWords.held(terms, on: card, .now)
        default: return nil
        }
    }
}
