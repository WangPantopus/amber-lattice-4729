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
            homes.first { $0.id == named.id && $0.offers("new_time") && $0.status != "new_dates" }
        }
    }

    /// What is said after "Running late". Homes that can't be reached stand on the page, with the same words.
    func heard(late result: CrewDayDetailAnswer.Result?) -> String? {
        let isShort = result?.homes.contains { $0.kind == "cannot" } ?? false
        late = isShort ? result : nil
        return isShort ? nil : result?.text ?? "\(CrewDayCount.homes(result?.moved ?? 0)) told."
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
        if let text = day.runningLate?.choices.first(where: { $0.minutes == minutes })?.text {
            CrewDayQuietLine(icon: .info, text: text).accessibilityIdentifier("crewDay.late.text")
        }
        CrewDayProblemNote(text: model.problem)
        PrimaryButton(title: "Tell the homes", isLoading: model.busy == "late", isEnabled: model.busy == nil) {
            let date = model.route?.date ?? day.offer.serviceDate
            await model.run("late", CrewDayCrewEndpoints.runningLate(day: day.id, minutes: minutes, date: date)) { model.heard(late: $0) }
        }
        .accessibilityIdentifier("crewDay.late.send")
    }
}

/// Late, and some homes can't be reached that day: the way to offer each of them another one.
struct CrewDayLateHomes: View {
    let words: String?
    let homes: [CrewDayHomeDTO]
    let onOffer: @MainActor (CrewDayHomeDTO) -> Void

    var body: some View {
        CrewDayStateCard(tone: "warn", title: homes.count == 1 ? "A home needs another day" : "Some homes need another day", words: words) {
            ForEach(homes) { home in
                CrewDayIconButton(title: "Offer \(home.shownName) another day", icon: .calendar) { onOffer(home) }
                    .accessibilityIdentifier("crewDay.late.offer")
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
    let onAnotherDay: @MainActor () -> Void

    var body: some View {
        if let text {
            CrewDayProblemNote(text: text)
            CrewDayAnotherDay(home: home, code: code, perform: onAnotherDay)
        }
    }
}

/// Under a refusal that says the home agreed to earlier hours: the one thing left to do about it.
struct CrewDayAnotherDay: View {
    let home: CrewDayHomeDTO
    /// The code of the refusal that stands above.
    let code: String?
    let perform: @MainActor () -> Void

    var body: some View {
        if code == "OUTSIDE_WINDOW", home.offers("new_time") {
            CrewDayIconButton(title: "Offer another day", icon: .calendar, perform: perform)
                .accessibilityIdentifier("crewDay.late.anotherDay")
        }
    }
}
