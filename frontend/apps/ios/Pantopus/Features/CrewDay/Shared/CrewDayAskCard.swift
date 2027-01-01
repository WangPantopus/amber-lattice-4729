//
//  CrewDayAskCard.swift
//  Pantopus
//
//  A question between a household and its crew, as each side reads it: one more photo, the address, or another day. The words,
//  the time to answer and the answers are the server's. A step this app doesn't know is left out.
//

import SwiftUI

extension CrewDayAskDTO {
    /// It still waits for somebody, or for the bank: both said yes, and the visit moves by itself once the first hold is gone.
    var isLive: Bool {
        ["open", "offered", "moving"].contains(state)
    }

    func offers(_ step: String) -> Bool {
        actions.contains { $0.key == step }
    }

    /// Its yes does something to the card. One to a crew that comes late the same day doesn't: no terms, no number, no note.
    var asksCard: Bool {
        offers("yes") && card != nil
    }

    /// The reader has to decide, rather than wait.
    var wantsAnswer: Bool {
        actions.contains { $0.key != "end" }
    }
}

extension CrewDayVisitDTO {
    /// A question waits for this household's answer.
    var asksFirst: Bool {
        asks.contains { $0.isLive && $0.wantsAnswer }
    }
}

/// What is asked, on which days, and by when.
struct CrewDayAskWords: View {
    let ask: CrewDayAskDTO

    var body: some View {
        // Once one time is offered, it stands in the title and the others are over.
        if ask.state == "open" {
            ForEach(ask.dates, id: \.self) { CrewDayWhen(text: "\($0.dateText), \($0.partText)") }
        }
        ForEach([ask.note, ask.crewNote].compactMap { $0 }.filter { !$0.isEmpty }, id: \.self) {
            CrewDayWords(text: "\u{201C}\($0)\u{201D}")
        }
    }
}

/// One that is over, and how it ended.
struct CrewDayAskEnded: View {
    let ask: CrewDayAskDTO

    var body: some View {
        if let answer = ask.answerText, !answer.isEmpty {
            CrewDayPanel(identifier: "crewDay.ask.ended") {
                CrewDayWords(text: ask.title, isQuiet: true)
                CrewDayWords(text: answer)
            }
        }
    }
}

/// The household's side. Until it says yes its visit stays as it was agreed, and saying nothing is no answer.
struct CrewDayVisitAsk: View {
    let ask: CrewDayAskDTO
    let model: CrewDayVisitModel
    /// The photos the crew has, where one more is asked for.
    let photos: CrewDayPhotoTray?

    /// No yes to terms that are old by now, nor beside a tap whose end nobody knows.
    private var steps: [String] {
        ["no", "share", "end"] + (ask.asksCard && (model.termsAreOld || model.unsure != nil) ? [] : ["yes"])
    }

    var body: some View {
        CrewDayStateCard(tone: ask.wantsAnswer ? "warn" : "info", title: ask.title, words: ask.text, deadline: ask.endsText) {
            CrewDayAskWords(ask: ask)
            if ask.offers("send_photo"), let photos {
                if photos.room == 0 { CrewDayWords(text: "They have three photos already. Take one out to make room.", isQuiet: true) }
                CrewDayPhotoPicker(tray: photos) { Task { await model.sendPhotos(photos.paths, for: ask) } }
            }
            // What happens to the card stands beside the yes that holds it.
            if ask.asksCard, !model.termsAreOld, let text = model.visit?.yes?.date?.text ?? ask.card?.text {
                CrewDayQuietLine(icon: .creditCard, text: text)
            }
            if model.sheet == nil, model.failedAsk == ask.id { CrewDayProblemNote(text: model.problem) }
            if ask.asksCard, model.termsAreOld {
                GhostButton(title: "Check again", isLoading: model.busy == "check", isEnabled: model.isFree) { await model.readTermsAnew() }
                    .accessibilityIdentifier("crewDay.terms.again")
            }
            ForEach(ask.actions.filter { steps.contains($0.key) }) { action in
                CrewDayActionButton(action: action, busy: model.busy) { Task { await model.answer(ask, action.key) } }
            }
            // The server says so; one from before it only once a yes was refused.
            if ask.offers("yes"), ask.needsCard || model.askNeedsCard, model.visit?.mayChangeCard == true, model.unsure == nil {
                GhostButton(title: "Use another card", isEnabled: model.isFree) { model.open(.card) }
                    .accessibilityIdentifier("crewDay.ask.card")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.ask.\(ask.kind)")
    }
}

/// The crew's side: what it asked, or a home that asks for another day.
struct CrewDayHomeAsks: View {
    let asks: [CrewDayAskDTO]
    let model: CrewDayHomeModel

    var body: some View {
        ForEach(asks) { ask in
            if ask.isLive {
                CrewDayStateCard(tone: ask.wantsAnswer ? "warn" : "info", title: ask.title, words: ask.text, deadline: ask.endsText) {
                    CrewDayAskWords(ask: ask)
                    ForEach(ask.actions.filter { ["agree_date", "no", "end"].contains($0.key) }) { action in
                        CrewDayActionButton(action: action, busy: model.busy == "ask_end" ? "end" : model.busy) { press(action.key, ask) }
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("crewDay.homeAsk.\(ask.kind)")
            } else {
                CrewDayAskEnded(ask: ask)
            }
        }
    }

    private func press(_ key: String, _ ask: CrewDayAskDTO) {
        switch key {
        case "agree_date": model.open(.agreeDate)
        case "no": model.open(.keepDate)
        default: Task { await model.run("ask_end", CrewDayCrewEndpoints.endAsk(home: model.homeId, ask: ask.id), done: "Taken back.") }
        }
    }
}
