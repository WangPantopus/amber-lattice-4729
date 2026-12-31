//
//  TakenCareSentences.swift
//  Pantopus
//
//  The words of "Taken care of" that the app itself holds, word for word from
//  `docs/product/autopilot-v2/10-first-part-contract.md`, section 9: the same on iPhone, iPad, Android and the web.
//

import Foundation

enum TakenCareSentences {
    static let title = "Taken care of"
    static let comingUp = "Coming up"
    static let doneToday = "Done today"
    static let nothingToday = "Nothing yet today"
    static let earlier = "Earlier"
    /// The same, for someone with the deal agent: its design's words.
    static let viewEarlier = "View earlier activity"
    static let off = "Off"
    static let lately = "Lately"
    static let remembers = "What Pantopus remembers"

    static let emptyTitle = "Nothing yet"
    static let emptyLine = "When you ask Pantopus for something, you can follow it here."
    static let ask = "Ask for something"

    static let unreadTitle = "Couldn\u{2019}t load this page"
    static let unreadLine = "It may be your connection, or it may be us. Things you\u{2019}ve set up may still go ahead."
    static let tryAgain = "Try again"

    static let pauseAll = "Pause all"
    static let pauseTitle = "Pause everything?"
    static let pauseBody = "Weekly and repeating plans, pickup reminders, reminders to order again, check-backs, plan alerts, "
        + "forecast checks for your plans and shop watches stop. Your briefings stay on. What is already posted stays up."
    static let resume = "Resume"
    static let resumed = "Everything is back on. Nothing is sent late."
    /// Someone's searches and comparisons wait for a look before they start again.
    static let resumedButDeals = "The rest is back on. Review your searches and comparisons to start them again."
    static let pausedTitle = "Everything is paused"
    static let pausedBody = "This is on, but it won\u{2019}t start until you resume."
    static let resumeAll = "Resume everything"
    static let notNow = "Not now"

    static let pausing = "Pausing\u{2026}"
    static let resuming = "Resuming\u{2026}"
    static let saving = "Saving\u{2026}"
    static let notSaved = "That didn\u{2019}t save. Try again."
    static let unsure = "We couldn\u{2019}t tell if that went through."
    static let checkAgain = "Check again"
    static let gone = "That isn\u{2019}t here any more."

    static let pauseUnsure = "I couldn\u{2019}t confirm the pause. Check your active deals."

    static let findWork = "Find work for me"
    static let planWeekend = "Plan my weekend"
    static let planWeekendLine = "Say how much you want to earn. I suggest jobs that don\u{2019}t overlap."
    static let findItem = "Find it for me"
    static let pick = "Choose one to see what Pantopus is doing."
}
