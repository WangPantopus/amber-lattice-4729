//
//  CrewDayFormMinutes.swift
//  Pantopus
//
//  How long one home takes, and the crew's other work that day.
//

import SwiftUI

/// Asked of every crew in the pilot, beside other work or not.
struct CrewDayFormMinutes: View {
    let model: CrewDayFormModel
    static let place = "crewDay.form.minutes"

    var body: some View {
        CrewDayTextBox(
            label: "Minutes for one home",
            text: typed,
            hint: hint,
            problem: model.problem != nil ? model.missingMinutes : nil,
            limit: 3,
            keyboard: .numberPad,
            identifier: Self.place
        )
        .id(Self.place)
    }

    /// Typed by the crew: an empty box says nothing yet.
    private var typed: Binding<String> {
        Binding(
            get: { model.draft.minutesPerHome.map(String.init) ?? "" },
            set: { model.draft.minutesPerHome = Int($0.filter { ("0"..."9").contains($0) }.prefix(3)) }
        )
    }

    private var hint: String {
        var words = ["Your way there included, so a day never takes more homes than fit."]
        if let fits = model.fitting { words.append(fits) }
        if !model.draft.hasOtherWork, let jobs = model.taken, !jobs.isEmpty { words.append(CrewDayFormModel.words(jobs)) }
        return words.joined(separator: " ")
    }
}

/// The hours already taken, and outside the pilot the minutes one home takes.
struct CrewDayFormOtherWork: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            otherWork
            if !model.asksMinutes, !model.usesPackages { stepper }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var stepper: some View {
        let minutes = model.minutes ?? 45
        return Stepper(value: Binding(get: { minutes }, set: { model.draft.minutesPerHome = $0 }), in: 10...600, step: 5) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(minutes) minutes for one home")
                    .scaledFont(15, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
                if let fitting = model.fitting {
                    Text(fitting)
                        .scaledFont(13)
                        .foregroundStyle(model.fits == 0 ? Theme.Color.error : Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var otherWork: some View {
        if model.draft.date == nil {
            CrewDayWords(text: "Pick the date to see your other jobs.", isQuiet: true)
        } else if let jobs = model.taken {
            CrewDayWords(text: CrewDayFormModel.words(jobs), isQuiet: true)
            if let others = model.otherTeamsWords { CrewDayQuietLine(icon: .users, text: others) }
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
}

private extension CrewDayFormModel {
    /// "5 homes fit in these hours."
    var fitting: String? {
        guard let fits else { return nil }
        let isWhole = draft.busy.isEmpty && (taken ?? []).isEmpty
        return (fits == 0 ? "No home fits" : "\(fits) \(fits == 1 ? "home fits" : "homes fit")")
            + (isWhole ? " in these hours." : " in the time left.")
    }

    static func words(_ jobs: [CrewDayJobsDTO.Job]) -> String {
        guard !jobs.isEmpty else { return "Nothing is on your Pantopus calendar that day. Add the hours you're busy." }
        var seen: [String] = []
        for job in jobs.map({ "\($0.what), \($0.timeText)" }) where !seen.contains(job) {
            seen.append(job)
        }
        return "On your calendar: \(seen.joined(separator: "; "))."
    }
}
