//
//  VisitMoneyWords.swift
//  Pantopus
//
//  What a private visit with a price says: when the poster's card is held and charged, and where a request stands once both said
//  yes and the money decides. Every sum is the server's. The card is the poster's alone. The website and Android say the same.
//

import Foundation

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
    @MainActor static func name(of card: PaymentMethodDTO) -> String {
        PaymentsViewModel.uiMethod(from: card).label
            .replacingOccurrences(of: " •• ", with: " ending in ")
            .replacingOccurrences(of: "Amex ", with: "American Express ")
    }

    /// When the money is held and when it is charged, said before every press that leads there.
    static func held(_ terms: VisitTerms, on card: VisitCard?, _ moment: Moment) -> String {
        let money = "\(VisitWords.price(terms.price)) is held on \(card?.name ?? "your card")"
        return [when(terms, card, money, moment), charged, calledOff].joined(separator: " ")
    }

    /// What the hold waits for.
    enum Moment {
        /// "Sam says yes", "you say yes"
        case yes(String)
        /// Both said yes already: this press asks for it.
        case now
    }

    private static func when(_ terms: VisitTerms, _ card: VisitCard?, _ money: String, _ moment: Moment) -> String {
        let once = switch moment {
        case let .yes(who): "when \(who)"
        case .now: "now"
        }
        guard let atLast = isHeldAtOnce(terms, on: card) else {
            return "\(money) \(once). For a visit further ahead it is held the day before."
        }
        return atLast ? "\(money) \(once)." : "Nothing is held \(once). \(money) the day before the visit."
    }

    /// Nil: not known of this card.
    private static func isHeldAtOnce(_ terms: VisitTerms, on card: VisitCard?) -> Bool? {
        guard let last = DealTimes.date(card?.heldAtOnceUntil), let ends = end(of: terms) else { return nil }
        return ends <= last
    }

    /// Once both said yes: "Hold $65 and book Sam".
    static func book(_ name: String, _ terms: VisitTerms, on card: VisitCard?) -> String {
        isHeldAtOnce(terms, on: card) == false ? "Book \(name)" : "Hold \(VisitWords.price(terms.price)) and book \(name)"
    }

    /// The words every task has.
    private static let charged = "It\u{2019}s charged when you confirm the work. If you don\u{2019}t answer or report a problem "
        + "within three days after it\u{2019}s marked done, it counts as confirmed."
    private static let calledOff = "If you call the visit off before it starts, the hold is released; a late cancellation can "
        + "cost a fee, which you see first."
    static let bankWantsYou = "Some banks want you to confirm a payment yourself. That can\u{2019}t be done for a visit, so such a "
        + "card won\u{2019}t work here."
    /// For the helper, before anybody is booked.
    static let setOffLater = "The money is held before the visit. Don\u{2019}t set off until you see that it\u{2019}s held."

    /// Whether the card is still good once the visit is over and paid.
    static func lasts(_ card: VisitCard, for terms: VisitTerms) -> Bool {
        guard let last = DealTimes.date(card.goodUntil), let ends = end(of: terms) else { return true }
        return ends < last
    }

    private static func end(of terms: VisitTerms) -> Date? {
        DealTimes.date(terms.start)?.addingTimeInterval(Double(terms.minutes ?? 0) * 60)
    }
}

extension VisitRequest {
    /// Both said yes: one time and one price are left.
    var isAgreed: Bool {
        ["holding", "unpaid", "not_paid"].contains(state)
    }

    /// The same card can't do it, or it is gone.
    var needsAnotherCard: Bool {
        guard unpaid?.anotherCard != true, let card, card.expired != true else { return true }
        return !VisitMoneyWords.lasts(card, for: agreedTime.terms)
    }

    /// As suggested where there was a change, else as asked.
    var agreedTime: VisitTime {
        VisitTime(agreed ?? change?.terms ?? asked, zone: timeZone)
    }

    /// The helper's suggestion alone goes, and what was asked stays; else the request ends.
    var takesBackChange: Bool {
        isHelpers && state == "suggested"
    }

    var takeBackTitle: String {
        if takesBackChange { return "Take back your suggestion?" }
        return isHelpers ? "Take back your yes?" : "Take back this request?"
    }

    var takeBackLine: String {
        if takesBackChange { return "While there is time you can still say yes or no to what was asked." }
        return state == "unpaid"
            ? "This request ends, and nobody is booked. \(otherName) is told."
            : "Nothing is booked, and \(otherName) is told."
    }

    /// Nil at every other step.
    var moneyStanding: VisitStanding? {
        switch state {
        case "holding": VisitStanding("Not booked yet", isHelpers ? waitsForMoney("yet") : asksBank, tone: .info)
        case "unpaid": VisitStanding("Not booked yet", isHelpers ? waitsForMoney(nil) : whyUnpaid, tone: .warning)
        case "not_paid":
            VisitStanding(
                "Nobody is booked",
                "The money wasn\u{2019}t held in time. " + (isHelpers ? "\(agreedTime.when) is free again." : "You can ask again.")
            )
        default: nil
        }
    }

    /// The same in a list, where nothing follows it.
    var listTitle: String {
        switch state {
        case "holding":
            "Not booked yet: " + (isHelpers ? "the money isn\u{2019}t held" : "we\u{2019}re asking your bank")
        case "unpaid":
            "Not booked yet: the money isn\u{2019}t held" + (isHelpers ? "" : ". You have until \(until)")
        case "not_paid":
            "Nobody is booked: the money wasn\u{2019}t held in time"
        default: standing.title
        }
    }

    private var asksBank: String {
        "You both said yes. We\u{2019}re asking your bank to hold \(agreedTime.price). This can take a few minutes."
    }

    private func waitsForMoney(_ yet: String?) -> String {
        let held = ["the money isn\u{2019}t held", yet].compactMap(\.self).joined(separator: " ")
        return "You both said yes, but \(held). Please don\u{2019}t set off. We\u{2019}ll tell you when it is."
    }

    /// The server's own sentence, and how long there is to do something about it.
    private var whyUnpaid: String {
        let why = unpaid?.line ?? "The money isn\u{2019}t held."
        return can.contains("pay") ? "\(why) You have until \(until)." : why
    }
}
