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
            line(sky.text, icon: .sun, isCaution: sky.fits == false)
                .accessibilityIdentifier("\(identifier).daylight")
        }
        if let people = read?.team, !people.text.isEmpty {
            line(people.text, icon: .users, isCaution: !people.free)
                .accessibilityIdentifier("\(identifier).team")
        }
    }

    /// A caution stands out of the form; the rest is said quietly.
    @ViewBuilder
    private func line(_ text: String, icon: PantopusIcon, isCaution: Bool) -> some View {
        if isCaution {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(.alertCircle, size: 14, color: Theme.Color.warning).accessibilityHidden(true)
                CrewDayWords(text: text)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityElement(children: .combine)
        } else {
            CrewDayQuietLine(icon: icon, text: text)
        }
    }
}
