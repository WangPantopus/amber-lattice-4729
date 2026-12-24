//
//  NeedsYouSentences.swift
//  Pantopus
//
//  The few sentences the app itself holds around "Needs you", word for word from
//  `docs/product/autopilot-v2/10-first-part-contract.md`, section 9: the same on iPhone, iPad, Android and the web.
//  Everything else on Today's "Needs you" is written by the server.
//

import Foundation

enum NeedsYouSentences {
    static let title = "Needs you"
    /// Beside the list on a big screen, while none of them is open.
    static let pickOne = "Pick one to see it here."
    static let notEverything = "We couldn\u{2019}t check everything."
    static let unread = NeedsYouAnswer.Words(
        title: "We couldn\u{2019}t check what needs you",
        line: "Something may be waiting. Things you\u{2019}ve set up, like a weekly plan, may still go ahead."
    )
    static let tryAgain = "Try again"
    static let done = "Done"
    static let undo = "Undo"
    static let notSaved = "That didn\u{2019}t save. Try again."
    static let dayTitle = "Couldn\u{2019}t load your day"
    static let dayLine = "It may be your connection, or it may be us. Things you\u{2019}ve set up, like a weekly plan, may still go ahead."

    /// After the app took one off the list itself, until the server's next line.
    static func more(_ count: Int) -> String {
        "\(count) more"
    }

    static func updating(from date: Date) -> String {
        "Updating. This is from \(time(date))."
    }

    static func offline(from date: Date) -> String {
        "You\u{2019}re offline. This is from \(time(date))."
    }

    /// "8:02 AM", with its day when that isn't today: "Tuesday, 8:02 AM".
    private static func time(_ date: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        return Calendar.current.isDateInToday(date) ? time : "\(date.formatted(.dateTime.weekday(.wide))), \(time)"
    }
}
