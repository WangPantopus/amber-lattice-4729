//
//  DesignedDecisions.swift
//  Pantopus
//
//  Debug builds only: the made-up people, cafés and prices the designed screens are shown with
//  (`docs/product/autopilot-v2/08-ui-sketches-all-devices.html`). Nothing here is real, nothing is sent anywhere, and a
//  release build has none of it.
//

#if DEBUG

import SwiftUI

enum DesignedDecisions {
    static let food = NeedsYouLook(.utensils, Theme.Color.warning, Theme.Color.warmAmberBg)
    static let coffee = NeedsYouLook(.coffee, Theme.Color.warning, Theme.Color.warmAmberBg)
    static let people = NeedsYouLook(.users, Theme.Color.primaryInk, Theme.Color.primary100)
    static let work = NeedsYouLook(.wrench, Theme.Color.primaryInk, Theme.Color.primary100)
    static let shop = NeedsYouLook(.store, Theme.Color.business, Theme.Color.businessBg)
    static let money = NeedsYouLook(.creditCard, Theme.Color.primaryInk, Theme.Color.primary100)

    // MARK: Buying

    static let lunch = Decision(
        id: "lunch",
        look: food,
        title: "Ginger bowl",
        subtitle: "Pier Kitchen \u{00B7} 6-minute walk from work",
        facts: [
            Decision.Fact(icon: .clock, title: "Ready at 12:15", line: "Back by 12:45, before your 1:00 meeting"),
            Decision.Fact(icon: .creditCard, title: "$12.40 on your Visa", line: "Can\u{2019}t be canceled once the kitchen accepts")
        ],
        acts: [
            Decision.Act(id: "order", title: "Order for $12.40"),
            Decision.Act(id: "other", title: "Show me something else", style: .quiet)
        ],
        ifNothing: "If you do nothing, nothing is ordered."
    )

    static var lunchSending: Decision {
        var decision = lunch
        decision.acts = [Decision.Act(id: "order", title: "Sending to Pier Kitchen\u{2026}", isBusy: true)]
        decision.ifNothing = "You can close this. Your Visa is charged only if they say yes, and we\u{2019}ll tell you either way."
        return decision
    }

    static var lunchOffline: Decision {
        var decision = lunch
        decision.facts[0] = Decision.Fact(icon: .clock, title: "Ready at 12:15", line: "As of 11:52")
        decision.note = Decision.Note(words: "You\u{2019}re offline, so you can\u{2019}t order right now.", tone: .warning, icon: .wifiOff)
        decision.acts = [Decision.Act(id: "order", title: "Order for $12.40", isEnabled: false)]
        decision.ifNothing = nil
        return decision
    }

    static let lunchRefused = Decision(
        id: "lunch.refused",
        look: food,
        title: "Lunch wasn\u{2019}t ordered",
        subtitle: "Pier Kitchen just stopped taking orders. You weren\u{2019}t charged.",
        acts: [
            Decision.Act(id: "other", title: "Show me something else"),
            Decision.Act(id: "close", title: "Close", style: .quiet)
        ]
    )

    static let lunchUnknown = Decision(
        id: "lunch.unknown",
        look: NeedsYouLook(.clock, Theme.Color.warning, Theme.Color.warningBg),
        title: "We don\u{2019}t know yet if lunch was ordered",
        subtitle: "Pier Kitchen hasn\u{2019}t answered.",
        facts: [
            Decision.Fact(icon: .creditCard, title: "If they accepted, you paid $12.40"),
            Decision.Fact(icon: .hand, title: "Please don\u{2019}t order again yet", line: "You could pay twice"),
            Decision.Fact(
                icon: .bell,
                title: "We\u{2019}ll check again at 12:10",
                line: "And tell you what we find, even if we still don\u{2019}t know"
            )
        ],
        acts: [
            Decision.Act(id: "call", title: "Call Pier Kitchen", style: .outlined),
            Decision.Act(id: "close", title: "OK", style: .quiet)
        ]
    )

    static let lunchPrice = Decision(
        id: "lunch.price",
        look: NeedsYouLook(.tag, Theme.Color.primaryInk, Theme.Color.primary100),
        title: "Your ginger bowl is $13.90 now",
        subtitle: "It was $12.40 when we found it.",
        facts: [Decision.Fact(icon: .creditCard, title: "$13.90 on your Visa", line: "Can\u{2019}t be canceled once the kitchen accepts")],
        acts: [
            Decision.Act(id: "order", title: "Order for $13.90"),
            Decision.Act(id: "close", title: "No, thanks", style: .quiet)
        ],
        ifNothing: "If you do nothing, nothing is ordered."
    )

    static let cardDeclined = Decision(
        id: "lunch.declined",
        look: NeedsYouLook(.creditCard, Theme.Color.warning, Theme.Color.warningBg),
        title: "Your Visa was declined",
        subtitle: "Lunch wasn\u{2019}t ordered and you weren\u{2019}t charged.",
        acts: [
            Decision.Act(id: "card", title: "Choose another card"),
            Decision.Act(id: "close", title: "Not now", style: .quiet)
        ]
    )

    // MARK: Telling people, booking, a card, a table

    static let tellGroup = Decision(
        id: "tell",
        look: people,
        title: "Tell your walking group?",
        subtitle: "Rain looks likely on Saturday",
        words: "It looks like rain on Saturday. Meet at Mill Caf\u{E9} at 9:00 instead? They\u{2019}re holding a table for us.",
        facts: [
            Decision.Fact(
                icon: .users, title: "Goes to 6 people in your walk chat", line: "Dana, Jordan, Lee, Marcus, Priya and Sam"
            )
        ],
        acts: [
            Decision.Act(id: "send", title: "Send to 6 people"),
            Decision.Act(id: "edit", title: "Edit the message", style: .quiet)
        ],
        ifNothing: "If you do nothing, no one is told and the caf\u{E9} lets the table go Friday at noon."
    )

    static let sentToFive = Decision(
        id: "tell.partly",
        look: people,
        title: "Sent to 5 of 6 people",
        subtitle: "It didn\u{2019}t go to Jordan.",
        facts: [Decision.Fact(icon: .messageCircle, title: "Trying again sends it only to Jordan")],
        acts: [
            Decision.Act(id: "again", title: "Try Jordan again"),
            Decision.Act(id: "close", title: "I\u{2019}ll tell Jordan", style: .quiet)
        ]
    )

    static let booking = Decision(
        id: "booking",
        look: work,
        title: "Gutter crew, new day",
        subtitle: "Monday, March 8 at 10 AM",
        facts: [
            Decision.Fact(icon: .cloudRain, title: "Thursday is too wet", line: "Clearwater Gutters offered Monday instead"),
            Decision.Fact(icon: .creditCard, title: "$145, the same price", line: "Pay after the work. Free to cancel until Sunday."),
            Decision.Fact(icon: .home, title: "You\u{2019}ll need to open the side gate", line: "You\u{2019}re home that morning")
        ],
        acts: [
            Decision.Act(id: "book", title: "Book Monday for $145"),
            Decision.Act(id: "days", title: "See other days", style: .quiet)
        ],
        ifNothing: "If you do nothing, nothing is booked. The offer ends Thursday at noon."
    )

    static let card = Decision(
        id: "card",
        look: NeedsYouLook(.mail, Theme.Color.error, Theme.Color.errorBg),
        title: "A birthday card for Mom",
        subtitle: "Should arrive by March 12",
        card: Decision.Card(
            design: "christmas-2026-07",
            words: "Happy birthday, Mom. We can\u{2019}t wait to see you.\nLove, Maya and Sam"
        ),
        facts: [
            Decision.Fact(icon: .mail, title: "To Linda Chen", line: "402 Harbor Street, Portland"),
            Decision.Fact(icon: .creditCard, title: "$4.00 on your Visa", line: "Can be stopped until Friday at 5")
        ],
        acts: [
            Decision.Act(id: "mail", title: "Mail it for $4.00"),
            Decision.Act(id: "change", title: "Change the card", style: .quiet)
        ],
        ifNothing: "If you do nothing, it stays a draft."
    )

    static let table = Decision(
        id: "table",
        look: shop,
        title: "Ask Alder Cup for a table?",
        subtitle: "Saturday at 9:00 AM",
        facts: [
            Decision.Fact(
                icon: .eye,
                title: "Alder Cup sees your first name and group size (7)",
                line: "Nothing else about you or your friends"
            ),
            Decision.Fact(icon: .clock, title: "They have until Wednesday at 5:00 to answer", line: "Then you decide. Asking is free.")
        ],
        acts: [
            Decision.Act(id: "ask", title: "Ask Alder Cup"),
            Decision.Act(id: "close", title: "Not now", style: .quiet)
        ],
        ifNothing: "If you do nothing, no one is asked."
    )

    static let tableFell = Decision(
        id: "table.fell",
        look: NeedsYouLook(.users, Theme.Color.warning, Theme.Color.warningBg),
        title: "Mill Caf\u{E9} can\u{2019}t hold your table",
        subtitle: "Your 6 friends think you\u{2019}re meeting there on Saturday at 9:00.",
        acts: [
            Decision.Act(id: "tell", title: "Tell them"),
            Decision.Act(id: "find", title: "Find another place first", style: .quiet)
        ],
        ifNothing: "No one is told until you see the message."
    )

    /// The same sheet, for the caf\u{E9}.
    static let tableForCafe = Decision(
        id: "cafe.table",
        look: shop,
        title: "A table for 7?",
        subtitle: "Saturday at 9:00 AM",
        facts: [
            Decision.Fact(icon: .users, title: "Maya, group of 7"),
            Decision.Fact(icon: .clock, title: "Please answer by Wednesday at 5:00"),
            Decision.Fact(icon: .calendar, title: "You\u{2019}d hold it until Friday at noon")
        ],
        acts: [
            Decision.Act(id: "hold", title: "Yes, we\u{2019}ll hold it"),
            Decision.Act(id: "time", title: "Offer another time", style: .quiet),
            Decision.Act(id: "no", title: "We can\u{2019}t", style: .quiet)
        ],
        pairsQuietActs: true,
        ifNothing: "If you do nothing, the request ends Wednesday at 5:00.",
        side: .business
    )

    // MARK: Asked only when it helps

    static let whereAreYou = Decision(
        id: "where",
        title: "Where are you?",
        subtitle: "So we can find something close.",
        acts: [
            Decision.Act(id: "location", title: "Use my location", icon: .navigation),
            Decision.Act(id: "type", title: "Type a place", style: .outlined)
        ],
        ifNothing: "Used for this answer, then forgotten."
    )

    static let calendar = Decision(
        id: "calendar",
        look: NeedsYouLook(.calendarDays, Theme.Color.primaryInk, Theme.Color.primary100),
        title: "Want lunch to fit around your meetings?",
        subtitle: "Pantopus would see when you\u{2019}re busy. Not what the meeting is, and not who\u{2019}s in it.",
        acts: [
            Decision.Act(id: "connect", title: "Connect my calendar"),
            Decision.Act(id: "close", title: "Not now", style: .quiet)
        ],
        ifNothing: "Lunch still works without it.",
        isStacked: true
    )
}

#endif
