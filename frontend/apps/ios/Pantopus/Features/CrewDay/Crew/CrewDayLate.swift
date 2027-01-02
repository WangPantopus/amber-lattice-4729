//
//  CrewDayLate.swift
//  Pantopus
//
//  A crew that runs late. The hours a home agreed to don't move by themselves: outside them it is asked first, and one that
//  can't be reached that day keeps its visit and is offered another day.
//

import SwiftUI

extension CrewDayPageModel {
    /// The homes that can't be reached today and still have no other day on offer.
    var needAnotherDay: [CrewDayHomeDTO] {
        guard let day, let late else { return [] }
        let homes = day.routes.flatMap { $0.stops + $0.offRoute } + day.groups.flatMap(\.homes)
        return late.homes.filter { $0.kind == "cannot" }.compactMap { named in
            homes.first { $0.id == named.id && ($0.offers("new_time") || $0.offers("release")) && $0.status != "new_dates" }
        }
    }

    /// The minutes of a "Running late" for the route on screen that went out and was never answered. Some homes may not know of it,
    /// and nobody finishes it but the same press again.
    var lateUnheard: Int? {
        guard busy != "late", let press = unanswered["late"], !press.isOver("late"),
              case let said = press.said.split(separator: " "), said.count == 2,
              String(said[1]) == route?.date ?? day?.offer.serviceDate else { return nil }
        return Int(said[0])
    }

    /// What is said after "Running late". Homes that can't be reached stand on the page, with the same words.
    func heard(late result: CrewDayDetailAnswer.Result?) -> String? {
        let isShort = result?.homes.contains { $0.kind == "cannot" } ?? false
        late = isShort ? result : nil
        return isShort ? nil : result?.text ?? "\(CrewDayCount.homes(result?.moved ?? 0)) told."
    }
}

/// Stays on the day's page and in its sheet until the same press has its answer.
struct CrewDayLateUnheard: View {
    let model: CrewDayPageModel

    var body: some View {
        if let minutes = model.lateUnheard {
            CrewDayQuietLine(
                icon: .clock,
                // Only a server that knows the press by its number moves nobody twice.
                text: "We haven't heard back about \"\(minutes) minutes\" yet. " + (model.day?.onceNumbers == true
                    ? "Some homes may not know. Tell the homes again."
                    : "The homes may know already. Check their times here first: telling them again would move them once more.")
            )
            .accessibilityIdentifier("crewDay.late.unheard")
        }
    }
}

/// "Running late": how much, and what that means for the homes that still wait, before anybody hears of it.
struct CrewDayLateForm: View {
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    @State private var minutes = 15

    private var choices: [Int] {
        let said = day.runningLate?.choices.map(\.minutes) ?? []
        return said.isEmpty ? [15, 30, 60, 90] : said
    }

    var body: some View {
        CrewDayField(label: "How late are you?", isGroup: true) {
            CrewDayPills(choices: choices.map { ($0, "\($0) minutes") }, isOn: { minutes == $0 }, pick: { minutes = $0 })
        }
        .accessibilityIdentifier("crewDay.late.minutes")
        // The same press is offered again.
        .onAppear { minutes = model.lateUnheard ?? minutes }
        if let text = day.runningLate?.choices.first(where: { $0.minutes == minutes })?.text {
            CrewDayQuietLine(icon: .info, text: text).accessibilityIdentifier("crewDay.late.text")
        }
        CrewDayLateUnheard(model: model)
        CrewDayProblemNote(text: model.problem)
        PrimaryButton(title: "Tell the homes", isLoading: model.busy == "late", isEnabled: model.busy == nil) {
            let date = model.route?.date ?? day.offer.serviceDate
            let number = model.number(of: "late", saying: "\(minutes) \(date)")
            let tell = CrewDayCrewEndpoints.runningLate(day: day.id, minutes: minutes, date: date, number: number)
            await model.run("late", tell) { model.heard(late: $0) }
        }
        .accessibilityIdentifier("crewDay.late.send")
    }
}

/// Late, and some homes can't be reached that day: each is offered another one, or let go where only that is left.
struct CrewDayLateHomes: View {
    let words: String?
    let homes: [CrewDayHomeDTO]
    let onOpen: @MainActor (CrewDayHomeDTO, CrewDayHomeOpening) -> Void

    var body: some View {
        CrewDayStateCard(tone: "warn", title: homes.count == 1 ? "A home needs another day" : "Some homes need another day", words: words) {
            ForEach(homes) { home in
                if home.offers("new_time") {
                    CrewDayIconButton(title: "Offer \(home.shownName) another day", icon: .calendar) { onOpen(home, .newTime) }
                        .accessibilityIdentifier("crewDay.late.offer")
                } else {
                    CrewDayIconButton(title: "Release \(home.shownName) at no charge", icon: .home) { onOpen(home, .release) }
                        .accessibilityIdentifier("crewDay.late.release")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.late.homes")
    }
}

/// Why a step didn't go through, with what is left to do about it.
struct CrewDayStepProblem: View {
    let text: String?
    let home: CrewDayHomeDTO
    let code: String?
    let next: String?
    let perform: @MainActor (String) -> Void

    var body: some View {
        if let text {
            CrewDayProblemNote(text: text)
            CrewDayWayOn(home: home, code: code, next: next, perform: perform)
        }
    }
}

/// Under a refusal that says the home agreed to other hours: the step the server names, where the home still offers it. None where it
/// names none: a crew that is too early waits, and its home needs no other day.
struct CrewDayWayOn: View {
    let home: CrewDayHomeDTO
    /// The code of the refusal that stands above.
    let code: String?
    let next: String?
    let perform: @MainActor (String) -> Void

    private var step: CrewDayActionDTO? {
        guard code == "OUTSIDE_WINDOW" else { return nil }
        return home.actions.first { $0.key == next }
    }

    var body: some View {
        if let step, ["new_time", "release"].contains(step.key) {
            CrewDayIconButton(title: step.label, icon: step.key == "release" ? .home : .calendar) { perform(step.key) }
                .accessibilityIdentifier("crewDay.late.\(step.key)")
        }
    }
}
