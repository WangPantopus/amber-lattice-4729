//
//  YourWeek.swift
//  Pantopus
//
//  "Your week" (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 8): up to five private jobs for the house,
//  already ticked, added with one button; then, one at a time, the few things that send someone a message, each with its
//  exact words. Plain values: where they come from is the caller's.
//

import SwiftUI

struct YourWeek: Equatable {
    /// The day's weather as the week shows it.
    struct Weather: Equatable {
        let icon: PantopusIcon
        let degrees: Int
        let spoken: String
    }

    /// A job for the house, ticked until the person leaves it out.
    struct Job: Identifiable, Equatable {
        let id: String
        /// Which of the seven days, from 0.
        let day: Int
        let title: String
        let why: String
    }

    /// Something already on a day: seen on a wide screen, where the week is seven days across.
    struct Event: Identifiable, Equatable {
        let id: String
        let day: Int
        let title: String
        let line: String
    }

    struct Day: Identifiable, Equatable {
        /// "Tue".
        let name: String
        let number: Int
        var weather: Weather?

        var id: Int {
            number
        }
    }

    /// Something that sends a message: asked by itself.
    struct Ask: Identifiable, Equatable {
        struct Face: Equatable {
            let initial: String
            let tint: Color
            let background: Color
        }

        let id: String
        var faces: [Face] = []
        var look: NeedsYouLook?
        /// On the list before its turn: "2 friends want to join Saturday", "Lee and Marcus".
        let shortTitle: String
        let shortLine: String
        let title: String
        /// What it says to whom, in the exact words.
        let line: String
        let yes: String
        let no: String
    }

    /// "March 1 to 7".
    let dates: String
    let days: [Day]
    var jobs: [Job]
    var events: [Event] = []
    var asks: [Ask]
    /// "Sam will see these too." Nil for someone who lives alone.
    var whoSees: String?
    /// "Sam sees them too", once they are added.
    var whoSeesAdded: String?
}

/// What the person did on the page.
enum YourWeekTap: Equatable {
    case add(Set<String>)
    case undoAdd
    case answer(String, yes: Bool)
}
