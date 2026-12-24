//
//  DesignedCoffee.swift
//  Pantopus
//
//  Debug builds only: the made-up regular coffee, from "every weekday?" to its receipt and refund.
//

#if DEBUG

import SwiftUI

extension DesignedDecisions {
    // MARK: Coffee

    static let everyWeekday = Decision(
        id: "weekday",
        look: NeedsYouLook(.check, Theme.Color.success, Theme.Color.successBg),
        title: "Sent to Mill Caf\u{E9}",
        subtitle: "$6.25. We\u{2019}ll tell you if they say yes or no.",
        offer: Decision.Offer(
            title: "That\u{2019}s 4 mornings. Every weekday?",
            terms: "We\u{2019}d order it at 7:30 unless you skip by 7:25. Your Visa is charged each time, up to $7 a day, until March 31.",
            yes: "Yes, every weekday",
            no: "No, just when I ask"
        ),
        isCentered: true
    )

    static let change = Decision(
        id: "change",
        title: "What would you like?",
        subtitle: "If you do nothing, we order your oat cortado.",
        choices: [
            Decision.Choice(id: "oat", title: "Oat cortado", detail: "$6.25"),
            Decision.Choice(id: "drip", title: "Drip coffee", detail: "$3.75"),
            Decision.Choice(id: "latte", title: "Iced oat latte", detail: "$6.50")
        ],
        acts: [
            Decision.Act(id: "today", title: "Just today"),
            Decision.Act(id: "every", title: "Every weekday", style: .outlined)
        ],
        pairsMainActs: true
    )

    static let receipt = Decision(
        id: "receipt",
        look: coffee,
        title: "Oat cortado",
        subtitle: "Picked up at 7:42 \u{00B7} $6.25",
        facts: [
            Decision.Fact(icon: .store, title: "Mill Caf\u{E9}", line: "221 Mill Road"),
            Decision.Fact(icon: .creditCard, title: "$6.25 paid with your Visa")
        ],
        acts: [
            Decision.Act(id: "wrong", title: "Something was wrong", style: .outlined),
            Decision.Act(id: "close", title: "Close", style: .quiet)
        ]
    )

    static let whatWasWrong = Decision(
        id: "wrong",
        look: coffee,
        title: "Oat cortado",
        subtitle: "Picked up at 7:42 \u{00B7} $6.25",
        question: "Was something wrong?",
        answers: [
            Decision.Answer(id: "notReady", title: "It wasn\u{2019}t ready"),
            Decision.Answer(id: "drink", title: "It was the wrong drink"),
            Decision.Answer(id: "amount", title: "I was charged the wrong amount"),
            Decision.Answer(id: "else", title: "Something else")
        ]
    )

    static let askRefund = Decision(
        id: "refund",
        look: coffee,
        title: "Ask for your $6.25 back?",
        subtitle: "Mill Caf\u{E9} decides",
        words: "My oat cortado wasn\u{2019}t ready at 7:42 today.",
        facts: [Decision.Fact(icon: .store, title: "Only Mill Caf\u{E9} sees this", line: "We\u{2019}ll tell you when they answer")],
        acts: [
            Decision.Act(id: "ask", title: "Ask for a refund"),
            Decision.Act(id: "tell", title: "Just let them know", style: .quiet)
        ]
    )

    static let refundRequested = Decision(
        id: "refund.requested",
        look: coffee,
        title: "Refund requested",
        subtitle: "Waiting for Mill Caf\u{E9} to answer",
        facts: [
            Decision.Fact(icon: .creditCard, title: "$6.25, not refunded yet", line: "We\u{2019}ll tell you what they decide"),
            Decision.Fact(icon: .coffee, title: "Your coffee orders wait until this is settled")
        ],
        acts: [Decision.Act(id: "close", title: "OK", style: .outlined)]
    )

    static let refunded = Decision(
        id: "refund.confirmed",
        look: money,
        title: "Your $6.25 is coming back",
        subtitle: "Mill Caf\u{E9} refunded your coffee",
        facts: [
            Decision.Fact(icon: .creditCard, title: "Going back to your Visa", line: "A bank can take a few days to show it"),
            Decision.Fact(icon: .coffee, title: "Your weekday coffee starts again tomorrow")
        ],
        note: Decision.Note(words: "You don\u{2019}t need to do anything.", tone: .good),
        acts: [Decision.Act(id: "close", title: "OK", style: .outlined)]
    )

    static let notSkipped = Decision(
        id: "skip.failed",
        look: coffee,
        title: "Not skipped yet",
        subtitle: "We couldn\u{2019}t reach Pantopus. Unless this goes through, your coffee will be ordered at 7:30.",
        acts: [
            Decision.Act(id: "again", title: "Try again"),
            Decision.Act(id: "close", title: "Leave it on", style: .quiet)
        ]
    )

    static let tooLate = Decision(
        id: "skip.late",
        look: coffee,
        title: "It\u{2019}s too late to skip today",
        subtitle: "Mill Caf\u{E9} accepted your coffee and charged your Visa $6.25. Pickup is at 7:42.",
        acts: [
            Decision.Act(id: "close", title: "OK", style: .outlined),
            Decision.Act(id: "tomorrow", title: "Skip tomorrow instead", style: .quiet)
        ]
    )
}

#endif
