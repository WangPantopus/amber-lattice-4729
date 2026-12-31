//
//  TradeQuestions.swift
//  Pantopus
//
//  The question before an answer that can't be undone, at the button that asked.
//

import SwiftUI

extension View {
    @MainActor
    func asksAboutTrade(_ model: ListingTradesModel, _ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO, at place: String)
        -> some View {
        let id = TradeQuestion(kind: kind, trade: trade, place: place).id
        return dialogsOpenHere { anchor in
            anchor.confirmationDialog(
                TradeQuestions.title(kind, trade),
                isPresented: DialogPlace.button(id).isPresented(model.question?.id) { model.question = nil },
                titleVisibility: .visible,
                presenting: model.question
            ) { question in
                Button(TradeQuestions.confirm(question.kind), role: .destructive) {
                    Task { await model.confirm(question) }
                }
                .accessibilityIdentifier("trade.confirm")
                Button(TradeQuestions.keep(question.kind), role: .cancel) { model.question = nil }
                    .accessibilityIdentifier("trade.keep")
            } message: { question in
                Text(TradeQuestions.message(question.kind, question.trade))
            }
        }
    }
}

@MainActor
enum TradeQuestions {
    static func title(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO) -> String {
        switch kind {
        case .decline: "Decline \(TradeWords.first(trade))\u{2019}s trade?"
        case .takeBack: "Take your offer back?"
        case .callOff: "Call off the trade?"
        }
    }

    static func confirm(_ kind: TradeQuestion.Kind) -> String {
        switch kind {
        case .decline: "Decline"
        case .takeBack: "Take it back"
        case .callOff: "Call it off"
        }
    }

    static func keep(_ kind: TradeQuestion.Kind) -> String {
        switch kind {
        case .decline: "Keep offer"
        case .takeBack: "Keep the offer"
        case .callOff: "Keep the trade"
        }
    }

    static func message(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO) -> String {
        let first = TradeWords.first(trade)
        switch kind {
        case .decline:
            return "A declined offer can\u{2019}t be reopened. \(first) is told, and can make a new one."
        case .takeBack:
            return "\(first) can\u{2019}t accept it any more, and nobody gets a message about it. You can make a new one "
                + "while \(TradeWords.title(trade.targetListing)) is on sale."
        case .callOff:
            let things = TradeWords.listed(TradeWords.everything(trade).map(TradeWords.title))
            let said = trade.swap?.saidByMe == true ? " You said you\u{2019}d swapped."
                : trade.swap?.saidByThem == true ? " \(first) said you\u{2019}d swapped." : ""
            return "\(things) go back on sale right away. \(first) is told that you called it off.\(said) "
                + "You can\u{2019}t bring this trade back. \(trade.isMine ? "You" : first) can make a new offer."
        }
    }
}
