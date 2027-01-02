//
//  CrewDayGroupCard.swift
//  Pantopus
//
//  The homes that reserved and wait for this crew's yes: how many stops, the work, the time and what is left for the crew.
//

import SwiftUI

struct CrewDayGroupCard: View {
    let group: CrewDayGroupDTO
    static let top = "crewDay.group"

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

/// In place of the yes and the no once the group isn't the one that was read. Reading it again brings them back.
struct CrewDayGroupReadAgain: View {
    let group: CrewDayGroupDTO
    let onRead: @MainActor ([String]) -> Void
    @Environment(\.crewDayShowAtTop) private var showAtTop

    var body: some View {
        CrewDayWords(text: "The group changed while you looked. Read how it stands now before you answer.")
        PrimaryButton(title: "Read it again") {
            let read = group.whatCounts
            showAtTop(CrewDayGroupCard.top)
            // The yes comes back in this place: not under a finger that taps twice.
            try? await Task.sleep(for: .milliseconds(800))
            onRead(read)
        }
        .accessibilityIdentifier("crewDay.group.readAgain")
    }
}

extension CrewDayGroupDTO {
    /// Everything a yes is given to. Its deadline and its sentences may move without making it another group.
    var whatCounts: [String] {
        [state, String(stops), version ?? "", minutesText ?? "", String(totalCents), netText ?? ""] + work.map { "\($0.homes) \($0.label)" }
            .sorted()
    }
}
