//
//  CrewDayDayRow.swift
//  Pantopus
//
//  One day in a crew's list.
//

import SwiftUI

/// A day in the crew's list: when and where first, then how many homes.
struct CrewDayDayRow: View {
    let day: CrewDayCardDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        CrewDayRowButton(identifier: "crewDay.dayRow", onOpen: onOpen) {
            Text("\(day.dateText), \(day.streetLabel)")
                .scaledFont(15.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text([day.title, day.windowText, day.teamName].compactMap(\.self).joined(separator: ", "))
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(count).scaledFont(14).foregroundStyle(Theme.Color.appTextStrong).padding(.top, 2)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { chips }
                VStack(alignment: .leading, spacing: Spacing.s1) { chips }
            }
            .padding(.top, Spacing.s1)
            if let bar = CrewDayProgress(day, minHomes: day.minHomes) { bar.padding(.top, Spacing.s2) }
        }
    }

    private var count: String {
        guard day.state.key == "open", let capacity = day.capacity else { return day.state.title }
        return "\(day.state.title) · \(day.committed) of \(capacity) spots taken"
    }

    @ViewBuilder private var chips: some View {
        CrewDayChip(text: day.state.label, tone: day.state.tone)
        if day.needsReply > 0 {
            CrewDayChip(text: "\(day.needsReply) \(day.needsReply == 1 ? "needs" : "need") a reply", tone: "warn")
        }
    }
}
