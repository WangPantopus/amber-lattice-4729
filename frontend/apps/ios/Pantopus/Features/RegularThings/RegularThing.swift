//
//  RegularThing.swift
//  Pantopus
//
//  Something that happens again by itself, as one sentence the person can edit
//  (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 6): "Order an oat cortado from Mill Café for 7:42 pickup on
//  weekdays, until March 31. Never more than $7 a day." Plain values: where they come from is the caller's.
//

import SwiftUI

struct RegularThing: Equatable {
    /// A piece of the sentence; one with an id is a word to tap.
    struct Piece: Equatable {
        let words: String
        var changes: String?
    }

    struct Time: Identifiable, Equatable {
        let id: String
        let title: String
        let line: String
        var opens = false
    }

    let title: String
    let sentence: [Piece]
    /// "Next: tomorrow, pickup 7:42", and the three times kept apart: told, skip by, ordered.
    let next: String
    let nextLine: String
    /// "Skip tomorrow". Nil when there is nothing to skip.
    var skip: String?
    var isOn = true
    var lately: [Time] = []
}

enum RegularThingTap: Equatable {
    /// A word of the sentence.
    case change(String)
    case skip
    case pause
    case stop
    case open(String)
}
