//
//  CrewDayHomeSheets.swift
//  Pantopus
//
//  A crew's steps at one home that need words, an amount or a time.
//

import SwiftUI

struct CrewDayHomeSheet: View {
    let step: CrewDayHomeModel.Step
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var text: String
    @State private var cents: Int?
    @State private var minutes = 20
    @State private var quoteMinutes: Int?
    private let startText: String

    init(step: CrewDayHomeModel.Step, page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.step = step
        self.page = page
        self.model = model
        startText = switch step {
        case .quote: page.home.scope ?? page.included.joined(separator: ". ")
        case .cantGetIn: "We're outside and can't get in. Can you open the gate or tell us how?"
        default: ""
        }
        _text = State(initialValue: startText)
        _cents = State(initialValue: step == .quote ? page.home.priceCents : nil)
        _quoteMinutes = State(initialValue: page.home.minutes)
    }

    private var home: CrewDayHomeDTO {
        page.home
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var title: String {
        switch step {
        case .quote: "Quote \(home.label)"
        case .decline: "Can't take \(home.label)?"
        case .release: "Release \(home.label)?"
        case .newTime: "Offer another time"
        case .onTheWay: "On our way"
        case .cantGetIn: "Can't get in"
        case .askPhoto: "Ask for one more photo"
        case .agreeDate: "Agree to a day"
        case .keepDate: "Keep \(home.label)'s visit as it is?"
        }
    }

    var body: some View {
        if step == .agreeDate, let ask = page.asks.first(where: { $0.offers("agree_date") }) {
            CrewDayAgreeSheet(ask: ask, page: page, model: model)
        } else {
            form
        }
    }

    private var form: some View {
        CrewDaySheet(
            title: title,
            holdsWork: text != startText || step == .newTime,
            isBusy: model.busy != nil,
            detents: [.newTime, .quote, .cantGetIn].contains(step) ? [.large] : [.medium, .large],
            onClose: model.close
        ) {
            content
        }
        .environment(\.mainButtonKind, .business)
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .quote: quote
        case .decline:
            box("A short note (optional)", placeholder: "We don't do three-story homes.")
            send("Tell them", CrewDayCrewEndpoints.decline(home: home.id, note: words))
        case .release:
            CrewDayWords(
                text: "It's free for them. Any hold still on their card is let go, and the spot opens for the next home. "
                    + "Other prices stay the same."
            )
            box("A short note (optional)")
            send("Release at no charge", CrewDayCrewEndpoints.release(home: home.id, note: words))
        case .newTime:
            CrewDayDatesForm(
                least: 1,
                windowStart: page.day.windowStart,
                windowEnd: page.day.windowEnd,
                note: "",
                button: "Send these times",
                isSending: model.busy == step.rawValue,
                problem: model.problem
            ) { body in
                Task {
                    await model.run(
                        step.rawValue,
                        CrewDayCrewEndpoints.offerTime(home: home.id, body),
                        done: "Sent. They pick one or cancel free."
                    )
                }
            }
        case .onTheWay:
            CrewDayArrivalPicker(minutes: $minutes, agreed: home.agreedUntilText)
            send("Tell this home", CrewDayHomeModel.onTheWay(home: home.id, minutes: minutes), done: "They know when to expect you.")
            if model.problem != nil {
                CrewDayWayOn(home: home, code: model.problemCode, next: model.problemNext) { model.perform($0)?() }
            }
        case .cantGetIn:
            box("Message", hint: "Only this household gets it. You don't see their number.")
            send("Tell the home we're outside", CrewDayCrewEndpoints.cantGetIn(home: home.id, note: words), isReady: !words.isEmpty)
            noAnswer
        case .askPhoto:
            box(
                "What should it show?",
                placeholder: "The front gutter. From the ground is fine.",
                hint: "They read this. Never ask anyone to climb."
            )
            send(
                "Ask for a photo",
                CrewDayCrewEndpoints.ask(home: home.id, kind: "photo", note: words),
                done: "Asked. You can quote without it."
            )
        case .keepDate:
            CrewDayWords(text: "They hear that you can't come another day. The visit stays as it is, and they can still cancel free.")
            box("A short note (optional)", placeholder: "We're only on your street that day.")
            send("Tell them", CrewDayCrewEndpoints.answerDate(home: home.id, refusal), done: "They know. The visit stays.")
        case .agreeDate:
            // The question went while this was open.
            CrewDayWords(text: "This home doesn't ask for another day any more. Its visit stays as it is.")
        }
    }

    private var refusal: CrewDayDateAnswerBody {
        var body = CrewDayDateAnswerBody(id: page.asks.first { $0.offers("no") }?.id ?? "")
        body.isNo = true
        body.setNote(words)
        return body
    }

    /// What a blocked home leaves to do, each only where the server offers it.
    private var noAnswer: some View {
        CrewDayPanel(title: "No answer?") {
            CrewDayWords(text: "Go on to your next stop, and come back if they open. Never report work here that wasn't done.")
            ForEach(home.actions.filter { ["skip", "new_time"].contains($0.key) }) { action in
                CrewDayIconButton(
                    title: action.label,
                    icon: action.key == "skip" ? .skipForward : .calendar,
                    isBusy: model.busy == action.key
                ) { model.perform(action.key)?() }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.blocked.\(action.key)")
            }
        }
    }

    @ViewBuilder private var quote: some View {
        CrewDayDollarBox(label: "Total, tax included", cents: $cents, identifier: "crewDay.quote.total")
        if home.minutes != nil || home.package != nil {
            CrewDayPackageMinutes(label: "Minutes, including travel", value: $quoteMinutes, tag: "crewDay.quote.minutes")
            CrewDayWords(text: "Only you see this.", isQuiet: true)
        }
        box("What it includes", hint: "They approve exactly this price and scope. It stands even if you change it later in a message.")
        send(
            cents.map { "Send quote for \(CrewDayMoney.text($0))" } ?? "Send quote",
            CrewDayCrewEndpoints.quote(home: home.id, totalCents: cents ?? 0, scope: words, minutes: quoteMinutes),
            isReady: cents != nil && !words.isEmpty,
            done: "Private quote sent."
        )
    }

    private func box(_ label: String, placeholder: String = "", hint: String? = nil) -> some View {
        CrewDayTextBox(label: label, text: $text, placeholder: placeholder, hint: hint, lines: 3...8, identifier: "crewDay.step.text")
    }

    @ViewBuilder
    private func send(
        _ title: String,
        _ endpoint: @autoclosure @escaping () -> Endpoint,
        isReady: Bool = true,
        done: String? = nil
    ) -> some View {
        CrewDayProblemNote(text: model.problem)
        PrimaryButton(title: title, isLoading: model.busy == step.rawValue, isEnabled: isReady) {
            // Made on the tap: an arrival time counts from now, not from when the sheet opened.
            await model.run(step.rawValue, endpoint(), done: done)
        }
        .accessibilityIdentifier("crewDay.step.send")
    }
}

/// "Arriving in about": twenty minutes, or a quick choice.
struct CrewDayArrivalPicker: View {
    @Binding var minutes: Int
    /// "until 12 PM", where the server says how long the agreed hours last.
    var agreed: String?

    var body: some View {
        CrewDayField(label: "Arriving in about", hint: agreed.map { "This home agreed to a time \($0)." }, isGroup: true) {
            CrewDayPills(choices: [10, 20, 30, 45, 60].map { ($0, "\($0) min") }, isOn: { minutes == $0 }, pick: { minutes = $0 })
        }
    }
}
