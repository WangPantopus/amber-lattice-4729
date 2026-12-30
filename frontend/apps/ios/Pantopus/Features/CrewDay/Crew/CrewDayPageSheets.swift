//
//  CrewDayPageSheets.swift
//  Pantopus
//
//  A crew's steps about the whole day that ask first: going ahead early, moving it, a message, running late, who works
//  it and calling it off.
//

import SwiftUI

struct CrewDayPageSheet: View {
    let sheet: CrewDayPageModel.Sheet
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    let open: CrewDayOpen
    @State private var text: String
    @State private var picked: Set<String>
    private static let hello = "We'll be on your street that day. We'll send an arrival time before we come."

    init(sheet: CrewDayPageModel.Sheet, day: CrewDayDetailDTO, model: CrewDayPageModel, open: @escaping CrewDayOpen) {
        self.sheet = sheet
        self.day = day
        self.model = model
        self.open = open
        _text = State(initialValue: sheet == .message ? Self.hello : sheet == .move ? CrewDayRainMove.usualNote : "")
        _picked = State(initialValue: Set(day.assignedUserIds))
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        switch sheet {
        case .share: CrewDayShareSheet(day: day, onClose: close, onPreview: preview)
        case .confirm: confirm
        case .move: move
        case .message: message
        case .late: late
        case .team: team
        case .past: CrewDayPastSheet(day: day, model: model)
        case .cancel: cancel
        }
    }

    private func close() {
        model.sheet = nil
    }

    private func preview(_ route: CrewDayRoute) {
        close()
        open(.crewDay(route))
    }

    private var confirm: some View {
        page("Go ahead with \(CrewDayCount.homes(day.card.committed))?") {
            CrewDayWords(
                text: "Every home keeps the price it agreed to, and hears now that the day is on. It stays on even if one cancels. "
                    + "New homes can still join."
            )
            if let money = day.money {
                CrewDayPanel {
                    let projected = CrewDayMoney.text(money.projectedNetCents)
                    CrewDayRows(rows: [.init(label: "Projected for you", value: projected, isStrong: true)])
                }
            }
            CrewDayProblemNote(text: model.problem)
            main("Confirm the day", "confirm") {
                await model.run("confirm", CrewDayCrewEndpoints.confirm(day: day.id)) { _ in "Confirmed. We told every home." }
            }
            GhostButton(title: "Keep waiting", isEnabled: model.busy == nil) { close() }
        }
    }

    private var move: some View {
        page(
            "Move for rain",
            line: day.lacksRainDate ? nil : "The visit is off for every home until it picks a date or cancels free. Prices stay the same.",
            holdsWork: !day.lacksRainDate && (day.onlyRainDate == nil || text != CrewDayRainMove.usualNote),
            isLarge: true
        ) { moving }
    }

    @ViewBuilder private var moving: some View {
        if let rain = day.onlyRainDate {
            CrewDayRainMove(
                rain: rain,
                check: day.rainCheck,
                note: $text,
                isSending: model.busy == "move",
                problem: model.problem,
                onSend: sendMove
            )
        } else if day.lacksRainDate {
            CrewDayNoRainDate(canCancel: day.can.cancel) { model.open(.cancel) }
        } else {
            // A day from before the first paid days still moves to other dates, whether or not it named a rain date.
            CrewDayDatesForm(
                least: 2,
                windowStart: day.form.windowStart,
                windowEnd: day.form.windowEnd,
                note: CrewDayRainMove.usualNote,
                button: "Send new dates",
                isSending: model.busy == "move",
                problem: model.problem
            ) { body in
                Task { await sendMove(body) }
            }
        }
    }

    private func sendMove(_ body: CrewDayDatesBody) async {
        await model.run("move", CrewDayCrewEndpoints.move(day: day.id, body)) { _ in "Sent. Each home answers for itself." }
    }

    private var message: some View {
        page(
            "Message every home",
            line: "Each home gets its own private message. Replies come back one by one.",
            holdsWork: text != Self.hello
        ) {
            CrewDayTextBox(label: "Message", text: $text, limit: 1000, lines: 4...10, identifier: "crewDay.day.messageText")
            CrewDayProblemNote(text: model.problem)
            main("Send", "message", isReady: !words.isEmpty) {
                await model.run("message", CrewDayCrewEndpoints.messageAll(day: day.id, text: words)) { result in
                    "Sent to \(CrewDayCount.homes(result?.sent ?? 0))."
                }
            }
        }
    }

    private var late: some View {
        page("Running late", line: "Every home still waiting on this route hears the new time.") {
            FittingColumns(minimum: 130, spacing: Spacing.s2) {
                ForEach([15, 30, 60, 90], id: \.self) { minutes in
                    GhostButton(title: "\(minutes) minutes", isLoading: model.busy == "late\(minutes)", isEnabled: model.busy == nil) {
                        let date = model.route?.date ?? day.offer.serviceDate
                        await model.run(
                            "late\(minutes)",
                            CrewDayCrewEndpoints.runningLate(day: day.id, minutes: minutes, date: date)
                        ) { result in "\(CrewDayCount.homes(result?.moved ?? 0)) told." }
                    }
                    .accessibilityIdentifier("crewDay.late.\(minutes)")
                }
            }
            CrewDayProblemNote(text: model.problem)
        }
    }

    private var team: some View {
        page("Who works this route", line: "Only they see addresses and access instructions, from the evening before.") {
            if let team = model.team {
                VStack(spacing: Spacing.s2) {
                    ForEach(team, id: \.id) { person in
                        CrewDayChoice(title: person.name, isBox: true, isOn: picked.contains(person.id)) {
                            if picked.contains(person.id) { picked.remove(person.id) } else { picked.insert(person.id) }
                        }
                    }
                }
            } else {
                ForEach(0..<2, id: \.self) { _ in Shimmer(height: 48, cornerRadius: Radii.lg) }
            }
            CrewDayWords(text: "With nobody picked, the business's owners and editors see them.", isQuiet: true)
            CrewDayProblemNote(text: model.problem)
            main("Save", "team", isReady: model.team != nil) {
                var fields = CrewDayFormBody.Fields()
                // Somebody who left the team can't be unticked here, so they come off with the next save.
                fields.assignedUserIds = (model.team ?? []).map(\.id).filter(picked.contains).sorted()
                await model.run("team", CrewDayCrewEndpoints.edit(day: day.id, fields)) { _ in "Saved." }
            }
        }
    }

    private var cancel: some View {
        page("Call off this day?", holdsWork: !words.isEmpty) {
            CrewDayWords(text: day.cancelText ?? "Every home hears now and pays nothing. This can't be undone.")
            CrewDayTextBox(label: "Why (optional)", text: $text, limit: 300, lines: 2...5, identifier: "crewDay.day.cancelReason")
            CrewDayProblemNote(text: model.problem)
            DestructiveButton(title: "Call it off", isLoading: model.busy == "cancel") {
                await model.run("cancel", CrewDayCrewEndpoints.cancel(day: day.id, reason: words))
            }
            .accessibilityIdentifier("crewDay.day.cancelYes")
            GhostButton(title: "Keep the day", isEnabled: model.busy == nil) { close() }
        }
    }

    private func page(
        _ title: String,
        line: String? = nil,
        holdsWork: Bool = false,
        isLarge: Bool = false,
        @ViewBuilder _ content: @escaping () -> some View
    ) -> some View {
        CrewDaySheet(
            title: title,
            line: line,
            holdsWork: holdsWork,
            isBusy: model.busy != nil,
            detents: isLarge ? [.large] : [.medium, .large],
            onClose: close,
            content: content
        )
    }

    private func main(_ title: String, _ key: String, isReady: Bool = true, _ perform: @escaping () async -> Void) -> some View {
        PrimaryButton(title: title, isLoading: model.busy == key, isEnabled: isReady, action: perform)
            .accessibilityIdentifier("crewDay.day.\(key)Send")
    }
}
