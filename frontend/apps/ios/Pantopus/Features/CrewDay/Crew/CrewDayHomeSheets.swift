//
//  CrewDayHomeSheets.swift
//  Pantopus
//
//  A crew's steps at one home that need words, an amount, a time or photos.
//

import SwiftUI

struct CrewDayHomeSheet: View {
    let step: CrewDayHomeModel.Step
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var text: String
    @State private var cents: Int?
    @State private var minutes = 20
    @State private var tray: CrewDayPhotoTray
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
        _tray = State(initialValue: CrewDayPhotoTray(place: .work(homeId: page.id), most: 8))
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
        case .extra: "Propose extra work"
        case .newTime: "Offer another time"
        case .onTheWay: "On our way"
        case .cantGetIn: "Can't get in"
        case .done: "Report the work done"
        }
    }

    var body: some View {
        CrewDaySheet(
            title: title,
            holdsWork: text != startText || cents != nil && step == .extra || !tray.photos.isEmpty || step == .newTime,
            isBusy: model.busy != nil,
            detents: [.done, .newTime, .quote, .extra].contains(step) ? [.large] : [.medium, .large],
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
                text: "They pay nothing, their card hold is let go, and the spot opens for the next home. Other prices stay the same."
            )
            box("A short note (optional)")
            send("Release at no charge", CrewDayCrewEndpoints.release(home: home.id, note: words))
        case .extra: extra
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
            CrewDayArrivalPicker(minutes: $minutes)
            send("Tell this home", CrewDayHomeModel.onTheWay(home: home.id, minutes: minutes), done: "They know when to expect you.")
        case .cantGetIn:
            box(
                "Message",
                hint: "Only this household gets it. If it stays blocked, offer another time. Never report unfinished work as done."
            )
            send("Ask the household", CrewDayCrewEndpoints.cantGetIn(home: home.id, note: words), isReady: !words.isEmpty)
        case .done: done
        }
    }

    @ViewBuilder private var quote: some View {
        CrewDayDollarBox(label: "Total, tax included", cents: $cents, identifier: "crewDay.quote.total")
        box("What it includes", hint: "They approve exactly this price and scope. It stands even if you change it later in a message.")
        send(
            cents.map { "Send quote for \(CrewDayMoney.text($0))" } ?? "Send quote",
            CrewDayCrewEndpoints.quote(home: home.id, totalCents: cents ?? 0, scope: words),
            isReady: cents != nil && !words.isEmpty,
            done: "Private quote sent."
        )
    }

    @ViewBuilder private var extra: some View {
        box("What is it?", placeholder: "Flush the detached garage downspout")
        CrewDayDollarBox(
            label: "Added price, tax included",
            cents: $cents,
            hint: (cents.map { "New total \(CrewDayMoney.text((home.priceCents ?? 0) + $0)). " } ?? "")
                + "Wait for their approval before you start it.",
            identifier: "crewDay.extra.amount"
        )
        send(
            "Send for approval",
            CrewDayCrewEndpoints.extra(home: home.id, description: words, amountCents: cents ?? 0),
            isReady: cents != nil && !words.isEmpty,
            done: "Sent. The original agreement stands until they approve."
        )
    }

    @ViewBuilder private var done: some View {
        CrewDayField(label: "Photos of the finished work", hint: "The first one is shown large.", isGroup: true) {
            CrewDayPhotoPicker(tray: tray)
        }
        box(
            "What you did here",
            placeholder: "Gutters cleared, downspouts flushed, debris hauled away. Back left downspout was packed.",
            hint: "They see this and the photos, and have 24 hours to look before the charge."
        )
        send(
            "Report done",
            CrewDayCrewEndpoints.done(home: home.id, photoPaths: tray.paths, summary: words),
            isReady: !tray.paths.isEmpty && !words.isEmpty && !tray.isBusy,
            done: "Reported. The household has 24 hours to look."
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

    var body: some View {
        CrewDayField(label: "Arriving in about", isGroup: true) {
            CrewDayPills(choices: [10, 20, 30, 45, 60].map { ($0, "\($0) min") }, isOn: { minutes == $0 }, pick: { minutes = $0 })
        }
    }
}
