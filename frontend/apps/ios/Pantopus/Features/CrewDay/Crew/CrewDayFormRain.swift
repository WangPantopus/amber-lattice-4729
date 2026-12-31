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
                    if let limits = model.limits?.rainText { CrewDayWords(text: limits, isQuiet: true) }
                    CrewDayProblemNote(text: model.rainDateOutside)
                    if let note = model.onRainDate?.rule?.note { CrewDayQuietLine(icon: .info, text: note) }
                    CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                        CrewDayTimeBox(label: "From", time: $model.draft.rainFrom)
                        CrewDayTimeBox(label: "Until", time: $model.draft.rainUntil)
                    }
                    CrewDayProblemNote(text: model.rainHoursOutside)
                    CrewDayFormCheck(read: model.rainCheck, identifier: "crewDay.form.rain")
                    CrewDayQuietLine(icon: .clock, text: free)
                } else {
                    CrewDayWords(text: "Pick the date of the visit first.", isQuiet: true)
                }
            }
        }
        .task(id: "\(model.hoursKey(rain, visit)) \(model.teamKey)") { await model.readRainDate() }
        .task(id: "\(model.hoursKey(rain, visit, model.draft.rainFrom, model.draft.rainUntil)) \(model.teamKey)") {
            await model.readRainCheck()
        }
    }

    private var rain: Date? {
        model.draft.hasRainDate ? model.draft.rainDate : nil
    }

    private var visit: Date {
        model.draft.date ?? .distantPast
    }

    private var free: String {
        let held = "The time isn't held for you. We check again before you offer it."
        guard let jobs = model.rainJobs, !jobs.isEmpty else { return held }
        return "On your calendar then: \(jobs.map { "\($0.what), \($0.timeText)" }.joined(separator: "; ")). \(held)"
    }
}

extension CrewDayFormModel {
    /// A rain date starts on the visit's own hours, on the first day after it.
    func toggleRainDate() {
        draft.hasRainDate.toggle()
        guard draft.hasRainDate, draft.rainDate == nil else { return }
        draft.rainDate = rainDates?.lowerBound
        draft.rainFrom = draft.from
        draft.rainUntil = draft.until
    }

    /// The fourteen days after the visit; nil until its date is picked.
    var rainDates: ClosedRange<Date>? {
        guard let visit = draft.date, let first = Calendar.current.date(byAdding: .day, value: 1, to: visit),
              let last = Calendar.current.date(byAdding: .day, value: 14, to: visit) else { return nil }
        return first...last
    }

    /// Another visit date takes a rain date that no longer follows it along.
    func keepRainDateAfterVisit() {
        guard let picked = draft.rainDate, let dates = rainDates, !dates.contains(picked) else { return }
        draft.rainDate = dates.lowerBound
    }
}
