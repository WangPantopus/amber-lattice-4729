//
//  CrewDayAskDTO.swift
//  Pantopus
//
//  A question between a household and its crew about when they come (`backend/services/crewDay/askDate.js`): what is asked, by
//  when, and what each answer is called. The visit stays as it is until both have said yes; silence never moves it.
//

import Foundation

struct CrewDayAskDTO: Decodable, Hashable, Identifiable {
    /// What a yes does to the card, where it does something.
    struct Card: Decodable, Hashable {
        let totalCents: Int
        @KeptPart var cardLast4: String?
        let text: String

        private enum CodingKeys: String, CodingKey {
            case text
            case totalCents = "total_cents"
            case cardLast4 = "card_last4"
        }
    }

    @Kept var id: String
    /// `date`, or something this app doesn't show yet.
    @Kept var kind: String
    /// Who began it: `crew` or `household`.
    @Kept var by: String
    /// `open`, `offered` while the household decides, then `answered`, `refused`, `ended` or `taken_back`.
    @Kept var state: String
    @Kept var title: String
    @KeptPart var text: String?
    @KeptPart var crewNote: String?
    @KeptPart var endsText: String?
    /// How it ended.
    @KeptPart var answerText: String?
    @KeptPart var card: Card?
    @KeptList var actions: [CrewDayActionDTO]

    private enum CodingKeys: String, CodingKey {
        case id, kind, by, state, title, text, card, actions
        case crewNote = "crew_note"
        case endsText = "ends_text"
        case answerText = "answer_text"
    }
}

/// `POST /visits/:id/ask-answer`. `cardOk` is the sum and the card that stood beside the yes.
struct CrewDayAskAnswerBody: Encodable, Hashable {
    let id: String
    let answer: String
    let cardOk: CrewDayChargeOk?

    init(_ ask: CrewDayAskDTO, answer: String) {
        id = ask.id
        self.answer = answer
        cardOk = answer == "yes" ? ask.card.flatMap { CrewDayChargeOk($0) } : nil
    }

    private enum CodingKeys: String, CodingKey {
        case id, answer
        case cardOk = "card_ok"
    }
}
