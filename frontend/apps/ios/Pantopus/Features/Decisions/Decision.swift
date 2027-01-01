//
//  Decision.swift
//  Pantopus
//
//  The one sheet for every decision (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 5), always in the same
//  order: what it is; the exact words or picture when something is sent; two or three facts; one filled button that
//  names the act and the amount; one quiet second choice; and what happens if the person does nothing. Buying, telling
//  people, booking, a card, a café's table, a refund and everything that can go wrong are this sheet with other content.
//  The content is plain values: where it comes from is the caller's.
//

import SwiftUI

struct Decision: Identifiable, Equatable {
    /// Something the person has to know before the button.
    struct Fact: Identifiable, Equatable {
        let icon: PantopusIcon
        let title: String
        var line: String?

        var id: String {
            title
        }
    }

    /// A picture card with its words, as it will be mailed.
    struct Card: Equatable {
        /// One of the app's card pictures (`HolidayCardPicture`).
        let design: String
        var paper: String?
        let words: String
    }

    /// A line in a box of its own, above the buttons: what stands in the way, or that nothing has to be done.
    struct Note: Equatable {
        enum Tone {
            case warning, good
        }

        let words: String
        let tone: Tone
        var icon: PantopusIcon?
    }

    /// The person writes the words themselves.
    struct Field: Equatable {
        let label: String
        /// The most letters it takes.
        let most: Int
        /// The person asked to write: the cursor is in it, and the keyboard up, as soon as it shows.
        var startsWriting = false
    }

    /// "Near Camas, WA · Change". The tap is the act `place`.
    struct Near: Equatable {
        let words: String
        var canChange = true
    }

    /// One of a few to pick from: the drink, for example, with its price.
    struct Choice: Identifiable, Equatable {
        let id: String
        let title: String
        var detail: String?
    }

    /// A row that is itself the answer: "It wasn't ready".
    struct Answer: Identifiable, Equatable {
        let id: String
        let title: String
    }

    struct Act: Identifiable, Equatable {
        enum Style {
            /// "Yes, do it", with the act and the amount.
            case filled
            case outlined
            /// Words alone: the quiet second choice.
            case quiet
        }

        let id: String
        let title: String
        var style = Style.filled
        var icon: PantopusIcon?
        /// It is on its way: the button says what it is doing, and nothing else can be tapped.
        var isBusy = false
        var isEnabled = true
        /// What else it does, right below it.
        var note: String?
        /// Where it leads outside Pantopus: the button asks which maps app.
        var maps: MapsPlace?
    }

    /// Making it regular, right after a yes: the question with all its terms, and two answers.
    struct Offer: Equatable {
        let title: String
        let terms: String
        let yes: String
        let no: String
    }

    /// Whose decision it is, for the filled button's color.
    enum Side {
        case person, business
    }

    let id: String
    /// Which place it was looked for from.
    var near: Near?
    /// Above everything else: what the person did about it already ("You told them at 10:38 PM").
    var already: String?
    var look: NeedsYouLook?
    let title: String
    var subtitle: String?
    /// The exact words that go out, and "Sam gets:" above them where it isn't plain whose they are.
    var words: String?
    var wordsLabel: String?
    /// In place of `words`, for the person's own.
    var field: Field?
    var card: Card?
    var facts: [Fact] = []
    /// Under the facts, in small letters.
    var small: String?
    var note: Note?
    var offer: Offer?
    var question: String?
    var answers: [Answer] = []
    var choices: [Choice] = []
    /// The first is the main one.
    var acts: [Act] = []
    /// Acts that share the last line ("Offer another time", "We can't").
    var pairsQuietActs = false
    /// The first two acts stand side by side ("Just today", "Every weekday").
    var pairsMainActs = false
    /// "If you do nothing, nothing is ordered."
    var ifNothing: String?
    var side = Side.person
    /// It says what just happened: a round picture over centered words.
    var isCentered = false
    /// It asks for something of the person's: its picture stands over the words, which take the whole width.
    var isStacked = false

    /// Shown while the act is on its way, in place of the second choice.
    var isBusy: Bool {
        acts.contains(where: \.isBusy)
    }
}

/// What came back from a decision.
enum DecisionTap: Equatable {
    /// `choice`: the one picked, where there were some.
    case act(String, choice: String?)
    case answer(String)
    /// Regular from now on, or not.
    case offer(Bool)
}
