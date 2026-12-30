//
//  CrewDayFormMinutes.swift
//  Pantopus
//
//  How long one home takes, and the crew's other work that day.
//

import SwiftUI

/// The hours already taken, the minutes one home takes, and how many homes the rest holds.
struct CrewDayFormMinutes: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.draft.hasOtherWork {
                otherWork
            } else if let jobs = model.jobs, !jobs.isEmpty {
                CrewDayWords(text: words(jobs), isQuiet: true)
            }
            Stepper(value: $model.draft.minutesPerHome, in: 10...600, step: 5) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(model.draft.minutesPerHome) minutes for one home")
                        .scaledFont(15, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                    if let fits = model.fits {
                        Text(fits == 0 ? "No home fits in the time left."
                            : "\(fits) \(fits == 1 ? "home fits" : "homes fit") in the time left.")
                            .scaledFont(13)
                            .foregroundStyle(fits == 0 ? Theme.Color.error : Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    @ViewBuilder private var otherWork: some View {
        if model.draft.date == nil {
            CrewDayWords(text: "Pick the date to see your other jobs.", isQuiet: true)
        } else if let jobs = model.jobs {
            CrewDayWords(text: words(jobs), isQuiet: true)
        }
        ForEach(model.draft.busy) { job in
            CrewDayBeside(alignment: .bottom) {
                CrewDayTimeBox(label: "Busy from", time: $model.draft.busy.row(job).from)
                CrewDayTimeBox(label: "Until", time: $model.draft.busy.row(job).until)
                CrewDayRemoveButton(label: "Remove these hours") { $model.draft.busy.remove(job) }
            }
        }
        if model.draft.busy.count < 8, model.draft.date != nil {
            CrewDayIconButton(title: "Add busy hours", icon: .plus) {
                model.draft.busy.append(.init(from: model.draft.from, until: CrewDayClock.time("10:00")))
            }
        }
    }

    private func words(_ jobs: [CrewDayJobsDTO.Job]) -> String {
        guard !jobs.isEmpty else { return "Nothing is on your Pantopus calendar that day. Add the hours you're busy." }
        var seen: [String] = []
        for job in jobs.map({ "\($0.what), \($0.timeText)" }) where !seen.contains(job) {
            seen.append(job)
        }
        return "On your calendar: \(seen.joined(separator: "; "))."
    }
}
