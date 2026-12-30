//
//  CrewDayAskCard.swift
//  Pantopus
//
//  A question about when the crew comes, as each side reads it. The words, the time to answer and the answers are the server's.
//

import SwiftUI

extension [CrewDayAskDTO] {
    /// The one that waits for the household's yes.
    var forHousehold: CrewDayAskDTO? {
        first { $0.kind == "date" && $0.state == "offered" && $0.actions.contains { $0.key == "yes" } }
    }

    /// What the crew asked, while it waits and how it ended.
    var fromCrew: CrewDayAskDTO? {
        first { $0.kind == "date" && $0.by == "crew" }
    }
}

/// The household decides. Until it says yes its visit stays as it was agreed, and saying nothing is no answer.
struct CrewDayAskCard: View {
    let ask: CrewDayAskDTO
    let model: CrewDayVisitModel

    var body: some View {
        CrewDayStateCard(tone: "warn", title: ask.title, words: ask.text, deadline: ask.endsText) {
            if let note = ask.crewNote, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let card = ask.card { CrewDayQuietLine(icon: .creditCard, text: card.text) }
            if model.sheet == nil, model.askFailed { CrewDayProblemNote(text: model.problem) }
            ForEach(ask.actions.filter { ["yes", "no"].contains($0.key) }) { action in
                CrewDayActionButton(action: action, busy: model.busy) { Task { await model.answer(ask, action.key) } }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.ask")
    }
}

/// What the crew asked this home, and where that stands.
struct CrewDayAskedPanel: View {
    let ask: CrewDayAskDTO

    var body: some View {
        CrewDayPanel(title: ask.title, identifier: "crewDay.home.asked") {
            if let text = ask.text, !text.isEmpty { CrewDayWords(text: text) }
            if let answer = ask.answerText, !answer.isEmpty { CrewDayWords(text: answer) }
            if let ends = ask.endsText, !ends.isEmpty { CrewDayQuietLine(icon: .clock, text: ends) }
        }
    }
}
