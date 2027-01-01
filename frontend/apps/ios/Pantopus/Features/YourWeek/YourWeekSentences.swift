//
//  YourWeekSentences.swift
//  Pantopus
//
//  The few words of "Your week" that the app itself holds, the same on iPhone, iPad, Android and the web. Every row,
//  reason, question and message is the server's.
//

import Foundation

enum YourWeekSentences {
    static let title = "Your week"
    static let set = WeekDTO.Words(title: "Your week is set", line: "That\u{2019}s all for this week.")
    static let closed = WeekDTO.Words(
        title: "This week\u{2019}s list has closed",
        line: "The next one is ready on Sunday at 5:00 PM."
    )
    static let loading = "Getting your week ready"
    static let unreadTitle = "Couldn\u{2019}t load your week"
    static let unreadLine = "It may be your connection, or it may be us."
    static let tryAgain = "Try again"
    static let failed = "That didn\u{2019}t work. Please try again."

    static let unsure = "We couldn\u{2019}t tell if that went through."
    static let checkAgain = "Check again"
    static let skip = "Skip for now"

    static let added = "Added"
    static let undo = "Undo"
    static let seeIt = "See it"
    static let whoToAsk = "Who to ask"
    static let then = "Then, one at a time"
    static let now = "Now, one at a time"
    static let boxes = "The ones with a box are ideas for the house. Untick one to leave it out."
    static let noForecast = "No forecast yet"

    static func add(_ count: Int) -> String {
        switch count {
        case 0: "Pick at least one"
        case 1: "Add this one"
        default: "Add these \(count)"
        }
    }

    static func alreadyThere(_ count: Int, of all: Int) -> String {
        let added = "Someone at home added \(count == 1 ? "it" : "them")."
        return count == all ? "Already on the list. \(added)" : "\(count) already on the list. \(added)"
    }

    static func after(_ count: Int) -> String {
        "\(count) more after this"
    }

    static func asked(_ name: String) -> String {
        "\(name) has been asked"
    }

    static func stillYours(_ name: String) -> String {
        "Still yours unless \(name) says yes."
    }

    static func partly(_ through: Int, of all: Int) -> String {
        "\(through) of \(all) answers went through. Try again for the rest."
    }
}
