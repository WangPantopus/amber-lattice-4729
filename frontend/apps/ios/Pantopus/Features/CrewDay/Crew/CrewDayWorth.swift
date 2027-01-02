//
//  CrewDayWorth.swift
//  Pantopus
//
//  What a finished day was worth: the sections under its sums, and the seasons. All of it is the server's; a part it leaves out
//  isn't there, and never a zero.
//

import SwiftUI

private extension CrewDayResultDTO {
    var isCompared: Bool {
        !compare.isEmpty || !(compareText ?? "").isEmpty
    }

    var hasFacts: Bool {
        tries != nil || between != nil || !given.isEmpty || !fees.isEmpty
    }
}

extension CrewDayResultDTO {
    /// An older server says nothing beside the sums.
    var saysItsWorth: Bool {
        !isUnknown && (isCompared || hasFacts || !assumed.isEmpty)
    }
}

struct CrewDayWorth: View {
    let day: CrewDayResultDTO

    var body: some View {
        VStack(spacing: Spacing.s4) {
            if day.isCompared { compared }
            if day.hasFacts { more }
            if !day.assumed.isEmpty { assumed }
        }
    }

    private var compared: some View {
        CrewDayPanel(title: "Compared", identifier: "crewDay.worth.compare") {
            if day.compare.isEmpty, let text = day.compareText { CrewDayWords(text: text) }
            // Each sentence says its amount itself.
            ForEach(day.compare, id: \.self) { way in
                VStack(alignment: .leading, spacing: 2) {
                    CrewDayWords(text: way.text)
                    if let hour = way.perHourCents { CrewDayWords(text: "\(CrewDayMoney.text(hour)) for each hour", isQuiet: true) }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var more: some View {
        CrewDayPanel(title: "What else counted", identifier: "crewDay.worth.more") {
            ForEach([day.tries?.text, day.between?.text].compactMap { $0 }.filter { !$0.isEmpty }, id: \.self) { CrewDayWords(text: $0) }
            ForEach(day.given, id: \.self) { CrewDayWords(text: $0.text) }
            if !day.fees.isEmpty {
                CrewDayRows(rows: day.fees.map { .init(label: $0.text, value: CrewDayCount.homes($0.homes)) })
            }
        }
    }

    /// Nobody said or measured these: they are named, and not in any sum.
    private var assumed: some View {
        CrewDayPanel(title: "What isn't known", identifier: "crewDay.worth.assumed") {
            ForEach(day.assumed, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
        }
    }
}

struct CrewDaySeasons: View {
    let now: CrewDaySeasonsDTO

    var body: some View {
        CrewDayPanel(title: "By season", identifier: "crewDay.worth.seasons") {
            CrewDayRows(rows: now.seasons.map { season in
                .init(label: season.label, value: CrewDayMoney.text(season.resultCents), under: season.text)
            })
            if let text = now.text, !text.isEmpty { CrewDayWords(text: text, isQuiet: true) }
        }
    }
}
