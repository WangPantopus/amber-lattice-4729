//
//  CrewDayFormCheck.swift
//  Pantopus
//
//  What the server says about the date and hours being planned, in its words: daylight, and whether the day's people are on
//  another route then. It only tells; nothing is held or refused.
//

import SwiftUI

struct CrewDayFormCheck: View {
    let read: CrewDayJobsDTO?
    /// "crewDay.form", or "crewDay.form.rain" for the rain date.
    let identifier: String

    var body: some View {
        if let sky = read?.daylight, !sky.text.isEmpty {
            CrewDayQuietLine(icon: sky.fits == false ? .alertCircle : .sun, text: sky.text)
                .accessibilityIdentifier("\(identifier).daylight")
        }
        if let people = read?.team, !people.text.isEmpty {
            CrewDayQuietLine(icon: people.free ? .users : .alertCircle, text: people.text)
                .accessibilityIdentifier("\(identifier).team")
        }
    }
}
