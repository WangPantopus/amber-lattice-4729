//
//  CrewDayAgreeSheet.swift
//  Pantopus
//
//  A home that has reserved asks for another day: the crew picks one it named, or offers another, which the home then decides on.
//

import SwiftUI

struct CrewDayAgreeSheet: View {
    let ask: CrewDayAskDTO
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var date: Date?
    @State private var from: Date
    @State private var until: Date
    @State private var note = ""
    @State private var pressed = false

    init(ask: CrewDayAskDTO, page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.ask = ask
        self.page = page
        self.model = model
        let first = ask.dates.first
        let hours = Self.hours(in: first?.part, page.day)
        _date = State(initialValue: CrewDayClock.date(first?.date))
        _from = State(initialValue: CrewDayClock.time(hours.from))
        _until = State(initialValue: CrewDayClock.time(hours.until))
    }

    /// The day's own hours, in the part of the day the home named.
    private static func hours(in part: String?, _ day: CrewDayHomePageDTO.Day) -> (from: String, until: String) {
        let (from, until) = (String(day.windowStart.prefix(5)), String(day.windowEnd.prefix(5)))
        if part == "afternoon", from < "12:00" { return ("12:00", until > "12:00" ? until : "16:00") }
        if part == "morning", from >= "12:00" { return ("08:00", "12:00") }
        return (from, until)
    }

    private var chosen: String? {
        date.map(CrewDayClock.day(_:))
    }

    private var missing: String? {
        if date == nil { return "Pick a day." }
        return CrewDayClock.minutes(until) > CrewDayClock.minutes(from) ? nil : "The end has to be after the start."
    }

    var body: some View {
        CrewDaySheet(
            title: "Agree to a day",
            line: "The price and the work stay the same.",
            holdsWork: true,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: model.close
        ) {
            VStack(spacing: Spacing.s2) {
                ForEach(ask.dates, id: \.self) { named in
                    CrewDayChoice(title: named.dateText, detail: named.partText, isOn: chosen == named.date) { pick(named) }
                        .accessibilityIdentifier("crewDay.agreeDate.named")
                }
            }
            CrewDayDateBox(
                label: ask.dates.contains { $0.date == chosen } ? "Or another day" : "Another day",
                date: $date,
                range: CrewDayClock.fromToday(1)...CrewDayClock.fromToday(21),
                problem: pressed && date == nil ? "Pick a day." : nil,
                identifier: "crewDay.agreeDate.date"
            )
            CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                CrewDayTimeBox(label: "From", time: $from)
                CrewDayTimeBox(label: "Until", time: $until)
            }
            CrewDayTextBox(
                label: "A short note (optional)",
                text: $note,
                limit: 300,
                lines: 2...5,
                identifier: "crewDay.agreeDate.note"
            )
            CrewDayQuietLine(
                icon: .info,
                text: "On a day and at a time they named, the visit can move at once. "
                    + "Otherwise they say yes first, and it stays until then."
            )
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            PrimaryButton(title: "Agree to \(date.map(CrewDayClock.words(_:)) ?? "this day")", isLoading: model.busy == "agree_date") {
                await send()
            }
            .accessibilityIdentifier("crewDay.agreeDate.send")
        }
        .environment(\.mainButtonKind, .business)
    }

    private func pick(_ named: CrewDayAskDTO.Day) {
        let hours = Self.hours(in: named.part, page.day)
        date = CrewDayClock.date(named.date)
        from = CrewDayClock.time(hours.from)
        until = CrewDayClock.time(hours.until)
    }

    private func send() async {
        pressed = true
        guard missing == nil, let chosen else { return }
        var body = CrewDayDateAnswerBody(id: ask.id)
        body.date = chosen
        body.windowStart = CrewDayClock.hour(from)
        body.windowEnd = CrewDayClock.hour(until)
        body.setNote(note)
        await model.run("agree_date", CrewDayCrewEndpoints.answerDate(home: page.id, body)) { answer in
            let now = answer.asks.first { $0.id == ask.id }
            return switch now?.state {
            case "offered": "Sent. They say yes first, and the visit stays until then."
            case "moving": "Agreed. The visit moves once their bank has answered."
            default: now?.answerText ?? "Agreed. They know."
            }
        }
    }
}
