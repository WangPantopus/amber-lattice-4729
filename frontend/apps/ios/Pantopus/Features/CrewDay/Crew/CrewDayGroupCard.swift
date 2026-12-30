//
//  CrewDayGroupCard.swift
//  Pantopus
//
//  The homes that reserved and wait for this crew's yes: how many stops, the work, the time and what is left for the crew.
//

import SwiftUI

struct CrewDayGroupCard: View {
    let group: CrewDayGroupDTO

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayStateCard(
                tone: group.state == "short" ? "warn" : "info",
                title: group.title,
                words: group.text,
                deadline: group.short?.untilText ?? group.answerByText
            ) { EmptyView() }
            if let changed = group.changedText, !changed.isEmpty { CrewDayQuietLine(icon: .info, text: changed) }
            if !group.work.isEmpty {
                CrewDayPanel(title: "The work", identifier: "crewDay.group.work") {
                    CrewDayRows(rows: group.work.map { .init(label: $0.label, value: CrewDayCount.homes($0.homes)) })
                    if let minutes = group.minutesText { CrewDayQuietLine(icon: .clock, text: minutes) }
                }
            }
            if let net = group.netText {
                CrewDayPanel(title: "About the money", identifier: "crewDay.group.money") {
                    CrewDayRows(rows: [
                        .init(label: "Homes pay", value: CrewDayMoney.text(group.totalCents)),
                        .init(label: "Left for you", value: net)
                    ])
                }
            }
        }
    }
}
