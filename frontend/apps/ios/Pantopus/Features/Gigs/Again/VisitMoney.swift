//
//  VisitMoney.swift
//  Pantopus
//
//  A private visit with a price: what each of the two reads of its money, and when the poster's card is asked for it. Every sum
//  is the server's. Nobody is booked before the money is held, or is to be held the day before.
//

import SwiftUI

enum VisitMoneyWords {
    static let takesSeconds = "This can take a few seconds."
    static let chooseCard = "Choose the card to hold the money on."
    static let endsFirst = "That card expires before the visit is over and paid. Choose another card, or an earlier day."
    static let enterPrice = "Enter a price of $0.50 or more, or 0 for a free visit."
    /// In cents: the least a card can be asked for.
    static let lowest = 50

    /// An answer that didn't go because of the card: another one is chosen next.
    static func isAboutCard(_ code: String?) -> Bool {
        ["CARD_REQUIRED", "CARD_EXPIRED", "CARD_ENDS_FIRST", "CARD_CHANGED", "CARD_NEEDS_YOU"].contains(code ?? "")
    }

    /// Dollars as they were typed: 0 for a free visit, nil for what is no price.
    static func amount(typed: String) -> Double? {
        if let cents = DealMoney.cents(typed: typed) { return cents >= lowest ? Double(cents) / 100 : nil }
        return Double(typed) == 0 ? 0 : nil
    }

    /// "65" or "72.50", as someone would type it.
    static func typed(_ price: Double) -> String {
        DealMoney.typed(cents: Int((price * 100).rounded()))
    }

    /// "Visa ending in 4242", as the server names it.
    static func name(of card: PaymentMethodDTO) -> String {
        PaymentsViewModel.uiMethod(from: card).label
            .replacingOccurrences(of: " •• ", with: " ending in ")
            .replacingOccurrences(of: "Amex ", with: "American Express ")
    }

    /// When the money is held, said before the yes. `yes`: "you say yes", "Sam says yes".
    static func held(_ terms: VisitTerms, on card: VisitCard?, once yes: String) -> String {
        let money = VisitWords.price(terms.price)
        guard let last = DealTimes.date(card?.heldAtOnceUntil), let ends = end(of: terms) else {
            return "\(money) is held when \(yes). For a visit further ahead it is held the day before."
        }
        return ends <= last
            ? "\(money) is held when \(yes)."
            : "Nothing is held when \(yes). \(money) is held the day before the visit."
    }

    /// Whether the card is still good once the visit is over and paid.
    static func lasts(_ card: VisitCard, for terms: VisitTerms) -> Bool {
        guard let last = DealTimes.date(card.goodUntil), let ends = end(of: terms) else { return true }
        return ends <= last
    }

    private static func end(of terms: VisitTerms) -> Date? {
        DealTimes.date(terms.start)?.addingTimeInterval(Double(terms.minutes ?? 0) * 60)
    }
}

extension VisitRequest {
    /// What is on the table: as agreed, else as suggested, else as asked.
    var current: VisitTerms {
        agreed ?? change?.terms ?? asked
    }

    /// The same card can't do it, or it is gone.
    var needsAnotherCard: Bool {
        unpaid?.anotherCard == true || card == nil || card?.expired == true
    }

    /// The steps of a visit with a price: both said yes, and the money decides.
    var moneyStanding: VisitStanding? {
        let time = VisitTime(current, zone: timeZone)
        switch state {
        case "holding":
            return VisitStanding(
                "Not booked yet",
                isHelpers
                    ? "You both said yes, and the bank is being asked to hold the money. Don\u{2019}t set off yet."
                    : "You both said yes. We\u{2019}re asking your bank to hold \(time.price). This can take a few minutes.",
                tone: .info
            )
        case "unpaid":
            return isHelpers
                ? VisitStanding(
                    "Not booked yet",
                    "The money for \(time.when) isn\u{2019}t held. Don\u{2019}t set off. We\u{2019}ll tell you when it is.",
                    tone: .warning
                )
                : VisitStanding(
                    "Nobody is booked yet",
                    "You both said yes, but \(time.price) isn\u{2019}t held. Hold it by \(until), or this request ends.",
                    tone: .warning
                )
        case "not_paid":
            return isHelpers
                ? VisitStanding("Not booked", "The money wasn\u{2019}t held in time. \(time.when) is free again.")
                : VisitStanding(
                    "Nobody is booked",
                    "\(time.price) wasn\u{2019}t held in time for \(time.when). You can ask again, with a card that works."
                )
        default:
            return nil
        }
    }
}

/// What the helper gets and what Pantopus keeps, as the server worked it out.
struct VisitSumRows: View {
    let sums: VisitSums
    /// Nil: the helper reads it.
    let helper: String?

    var body: some View {
        DealRow(
            label: helper.map { "\($0) gets" } ?? "You get",
            value: VisitWords.price(sums.helperGets),
            identifier: "visit.helperGets"
        )
        PlaceRowDivider()
        DealRow(
            label: sums.isRepeat == true ? "Repeat fee" : "Pantopus fee",
            value: VisitWords.price(sums.fee),
            note: "Out of the price. Card costs are included.",
            identifier: "visit.fee"
        )
    }
}

/// The money of a request: the sums while it waits, the card for who pays, and what isn't held of a booked one.
struct VisitMoneyRows: View {
    let request: VisitRequest
    let card: VisitCard?
    /// Nil: the card can't be another one now.
    var onCard: (() -> Void)?

    var body: some View {
        if let line = request.notHeld?.line, request.state == "booked" {
            DealCard(
                title: line,
                tone: ["failed", "ends_first"].contains(request.notHeld?.state ?? "") ? .warning : .info,
                identifier: "visitRequest.notHeld"
            )
        }
        if let sums = request.sums, request.isWaiting {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VisitSumRows(sums: sums, helper: request.isHelpers ? nil : request.otherName)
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

    /// When it is held, for who pays, before the last yes.
    private var held: String? {
        guard !request.isHelpers else { return nil }
        switch request.state {
        case "asked": return VisitMoneyWords.held(request.current, on: card, once: "\(request.otherName) says yes")
        case "suggested": return VisitMoneyWords.held(request.current, on: card, once: "you say yes")
        default: return nil
        }
    }
}
