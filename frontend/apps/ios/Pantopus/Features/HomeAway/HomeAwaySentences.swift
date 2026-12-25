//
//  HomeAwaySentences.swift
//  Pantopus
//
//  The words of "Home while you're away" that the app itself holds (contract 16, section 11), the same on every platform.
//  Everything else is the server's.
//

import Foundation

enum HomeAwaySentences {
    static let door = "See what\u{2019}s happening at home while you\u{2019}re away"
    /// On the travel dates, opened from "Going away?".
    static let datesFor = "These days are also used for Home while you\u{2019}re away. Your letters wait until you\u{2019}re back."
    static let atHome = "At home"
    static let plans = "Your plans"
    static let goesOn = "Pantopus goes on with"
    static let leaveOff = "Leave them off"
    static let didNotSave = "That didn\u{2019}t save. Try again."
    static let unsureTap = "We don\u{2019}t know yet if that went through."
    static let notEverything = "We couldn\u{2019}t check everything"
    static let changed = "That has changed. This is how it stands now."
    static let unread = "We couldn\u{2019}t check what\u{2019}s happening at home"
    static let unreadLine = "It may be your connection, or it may be us."
    static let offline = "You\u{2019}re offline. No one is asked."
    static let noWords = "We can\u{2019}t show the exact words just now, so nothing can be sent. Try again in a while."
    static let nothing = "If you do nothing, no one is told."
    static let pauseBody = "It stays paused until you turn it on again. We\u{2019}ll remind you when you\u{2019}re back."

    static func pause(_ title: String) -> String {
        "Pause \u{201C}\(title)\u{201D}?"
    }

    static func gets(_ name: String) -> String {
        "\(name) gets:"
    }

    /// `asks`: a request, not a task that is given.
    static func notTold(_ name: String, asks: Bool) -> String {
        "\(name) isn\u{2019}t told that you\u{2019}re away" + (asks ? ", or why you ask" : "")
    }

    static func unsure(_ name: String) -> String {
        "We don\u{2019}t know yet if that reached \(name)."
    }

    static func old(from time: String) -> String {
        "\(unread). This is from \(time)."
    }
}
