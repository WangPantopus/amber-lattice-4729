//
//  VisitMoneyWords.swift
//  Pantopus
//
//  The steps of a private visit with a price, once both said yes and the money decides. This version can't pay for one: it says
//  where such a request stands, and lets go of it. The website and Android say the same.
//

import Foundation

extension VisitRequest {
    /// Both said yes: one time and one price are left.
    var isAgreed: Bool {
        ["holding", "unpaid", "not_paid"].contains(state)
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

    /// The server's own sentence, and that this version can't do it.
    private var whyUnpaid: String {
        let why = unpaid?.line ?? "The money isn\u{2019}t held."
        return can.contains("pay") ? "\(why) Open the latest version of Pantopus to do this. You have until \(until)." : why
    }
}
