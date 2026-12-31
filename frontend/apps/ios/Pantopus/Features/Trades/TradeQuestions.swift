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
                TradeQuestions.title(kind, trade, on: model.listingId),
                isPresented: DialogPlace.button(id).isPresented(model.question?.id) { model.question = nil },
                titleVisibility: .visible,
                presenting: model.question
            ) { question in
                if TradeQuestions.offersYes(question) {
                    Button("Yes, we\u{2019}ve swapped") { Task { await model.swapped(question.trade, "yes") } }
                        .accessibilityIdentifier("trade.swap.yes")
                }
                Button(TradeQuestions.confirm(question.kind), role: question.kind == .putBack ? nil : .destructive) {
                    Task { await model.confirm(question) }
                }
                .accessibilityIdentifier("trade.confirm")
                Button(TradeQuestions.keep(question.kind), role: TradeQuestions.keepRole) { model.question = nil }
                    .accessibilityIdentifier("trade.keep")
            } message: { question in
                Text(TradeQuestions.message(question.kind, question.trade))
            }
        }
    }
}

@MainActor
enum TradeQuestions {
    /// Calling off after the other one said "swapped": saying yes stands beside it.
    static func offersYes(_ question: TradeQuestion) -> Bool {
        question.kind == .callOff && question.trade.swap?.saidByThem == true && question.trade.allows("say_swapped")
    }

    /// `itemId`: the item of the page the question is asked on.
    static func title(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO, on itemId: String) -> String {
        switch kind {
        case .decline: "Decline \(TradeWords.first(trade))\u{2019}s trade?"
        case .takeBack: "Take your offer back?"
        case .callOff: "Call off the trade?"
        case .putBack:
            "Put \(TradeWords.mine(trade).first { $0.id == itemId }.map(TradeWords.the) ?? "it") back on sale?"
        }
    }

    static func confirm(_ kind: TradeQuestion.Kind) -> String {
        switch kind {
        case .decline: "Decline"
        case .takeBack: "Take it back"
        case .callOff: "Call it off"
        case .putBack: "Put it back on sale"
        }
    }

    /// From iOS 26 the question is a bubble that leaves out a button marked Cancel, and the drawings have one that keeps
    /// things. Before that the mark stays, so that no second "Cancel" is added under it.
    static var keepRole: ButtonRole? {
        if #available(iOS 26, *) { nil } else { .cancel }
    }

    static func keep(_ kind: TradeQuestion.Kind) -> String {
        switch kind {
        case .decline: "Keep offer"
        case .takeBack: "Keep the offer"
        case .callOff: "Keep the trade"
        case .putBack: "Keep it sold"
        }
    }

    static func message(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO) -> String {
        let first = TradeWords.first(trade)
        switch kind {
        case .putBack:
            let theirs = TradeWords.theirs(trade)
            return "People can find it and make offers again. The trade with \(first) stays finished, and their "
                + "\(TradeWords.listed(theirs.map(TradeWords.title))) \(theirs.count > 1 ? "aren\u{2019}t" : "isn\u{2019}t") changed."
        case .decline:
            return "A declined offer can\u{2019}t be reopened. \(first) is told, and can make a new one."
        case .takeBack:
            return "\(first) can\u{2019}t accept it any more, and nobody gets a message about it. You can make a new one "
                + "while \(TradeWords.the(trade.targetListing)) is on sale."
        case .callOff:
            let things = TradeWords.listed((TradeWords.mine(trade) + TradeWords.theirs(trade)).map(TradeWords.the))
            if trade.swap?.saidByThem == true, trade.swap?.saidByMe != true {
                return "\(first) already said that you two swapped. If you did, say yes instead. If you call it off, "
                    + "\(things) go back on sale right away. \(first) is told."
            }
            let said = trade.swap?.saidByMe == true ? " You said you\u{2019}d swapped." : ""
            return "\(TradeWords.capital(things)) go back on sale right away. \(first) is told that you called it off.\(said)\n\n"
                + "You can\u{2019}t bring this trade back. \(trade.isMine ? "You" : first) can make a new offer."
        }
    }
}
