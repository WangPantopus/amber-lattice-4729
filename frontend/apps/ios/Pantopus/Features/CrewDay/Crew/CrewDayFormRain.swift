//
//  CrewDayFormRain.swift
//  Pantopus
//
//  The rain date of a Crew Day, chosen while the day is made.
//

import SwiftUI

/// One backup date, offered with the day. Each home chooses it, and the time isn't held.
struct CrewDayFormRain: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        FormFieldGroup("Rain date") {
            CrewDayChoice(
                title: "Offer a rain date",
                detail: "Homes read it before they book. If it rains, each one chooses it or cancels free.",
                isBox: true,
                isOn: model.draft.hasRainDate
            ) { model.toggleRainDate() }
                .accessibilityIdentifier("crewDay.form.rain")
            if model.draft.hasRainDate {
                if let dates = model.rainDates {
                    CrewDayDateBox(
                        label: "Backup",
                        date: $model.draft.rainDate,
                        range: dates,
                        problem: model.problem != nil && model.draft.rainDate == nil ? "Pick the rain date, or turn it off." : nil,
                        identifier: "crewDay.form.rainDate"
                    )
                    .id("crewDay.form.rainDate")
                    CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                        CrewDayTimeBox(label: "From", time: $model.draft.rainFrom)
                        CrewDayTimeBox(label: "Until", time: $model.draft.rainUntil)
                    }
                    CrewDayQuietLine(icon: .clock, text: free)
                } else {
                    CrewDayWords(text: "Pick the date of the visit first.", isQuiet: true)
                }
            }
        }
        .task(id: "\(model.draft.hasRainDate) \(model.draft.rainDate?.timeIntervalSince1970 ?? 0)") { await model.readRainJobs() }
    }

    private var free: String {
        let held = "The time isn't held for you. We check again before you offer it."
        guard let jobs = model.rainJobs, !jobs.isEmpty else { return held }
        return "On your calendar then: \(jobs.map { "\($0.what), \($0.timeText)" }.joined(separator: "; ")). \(held)"
    }
}
