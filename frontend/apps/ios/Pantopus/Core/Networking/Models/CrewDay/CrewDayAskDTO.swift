//
//  CrewDayAskDTO.swift
//  Pantopus
//
//  A question between a household and its crew (`backend/services/crewDay/asks.js`, `askDate.js`): one more photo or the address
//  while a price is worked out, or another time to come. A visit stays as it is until both have said yes; silence never moves it.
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

    /// A day the household named, and the part of it that suits.
    struct Day: Decodable, Hashable {
        @Kept var date: String
        /// `morning`, `afternoon` or `any`.
        @Kept var part: String
        @Kept var dateText: String
        @Kept var partText: String

        private enum CodingKeys: String, CodingKey {
            case date, part
            case dateText = "date_text"
            case partText = "part_text"
        }
    }

    @Kept var id: String
    /// `photo`, `address` or `date`.
    @Kept var kind: String
    /// Who began it: `crew` or `household`.
    @Kept var by: String
    /// `open`, `offered` while the household decides, `moving` while both agreed and the bank hasn't let the first hold go, then
    /// `answered`, `refused`, `ended` or `taken_back`.
    @Kept var state: String
    @Kept var title: String
    @KeptPart var text: String?
    @KeptPart var note: String?
    @KeptList var dates: [Day]
    @KeptPart var crewNote: String?
    @KeptPart var endsText: String?
    /// How it ended.
    @KeptPart var answerText: String?
    @KeptPart var card: Card?
    /// The card on file couldn't be held for the day that is offered.
    @Kept var needsCard: Bool
    @KeptList var actions: [CrewDayActionDTO]

    private enum CodingKeys: String, CodingKey {
        case id, kind, by, state, title, text, note, dates, card, actions
        case needsCard = "needs_card"
        case crewNote = "crew_note"
        case endsText = "ends_text"
        case answerText = "answer_text"
    }
}

/// `POST /visits/:id/ask-answer`. `yes` is what stood beside the button; `cardOk` the same for a server from before it.
struct CrewDayAskAnswerBody: Encodable, Hashable {
    let id: String
    let answer: String
    let yes: CrewDayYes?
    let cardOk: CrewDayChargeOk?

    init(_ ask: CrewDayAskDTO, answer: String, shown: CrewDayYesTerms?) {
        id = ask.id
        self.answer = answer
        yes = answer == "yes" ? CrewDayYes(shown) : nil
        cardOk = answer == "yes" ? ask.card.flatMap { CrewDayChargeOk($0) } : nil
    }

    private enum CodingKeys: String, CodingKey {
        case id, answer, yes
        case cardOk = "card_ok"
    }
}

/// That a household may ask for another day now, until when, and what a yes will do to its card.
struct CrewDayCanAskDateDTO: Decodable, Hashable {
    @Kept var untilText: String
    @Kept var firstDate: String
    @Kept var lastDate: String
    @KeptPart var cardText: String?
    @KeptPart var totalCents: Int?
    @KeptPart var cardLast4: String?
    /// "Wednesday to Saturday" and "10 AM to 3 PM", where not every day will do.
    @KeptPart var daysText: String?
    @KeptPart var hoursText: String?
    /// The same by date, where they change on one.
    @KeptList var hours: [CrewDayPilotDTO.Hours]

    /// "10 AM to 4 PM", only where a picked date has other hours than the sentence above it says.
    func otherHours(on date: Date?) -> String? {
        guard let date, let there = hours.covering(CrewDayClock.day(date)), there.text != hoursText else { return nil }
        return there.text
    }

    private enum CodingKeys: String, CodingKey {
        case hours
        case daysText = "days_text"
        case hoursText = "hours_text"
        case untilText = "until_text"
        case firstDate = "first_date"
        case lastDate = "last_date"
        case cardText = "card_text"
        case totalCents = "total_cents"
        case cardLast4 = "card_last4"
    }
}

/// `POST /visits/:id/ask-date`. Without the sentence about the card on the screen no yes for it goes along.
struct CrewDayWishBody: Encodable, Hashable {
    struct Day: Encodable, Hashable {
        let date: String
        let part: String
    }

    let dates: [Day]
    let note: String?
    let yes: CrewDayYes?
    let cardOk: CrewDayChargeOk?

    init(_ dates: [Day], note: String, shown: CrewDayCanAskDateDTO, terms: CrewDayYesTerms?) {
        yes = CrewDayYes(terms)
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        self.dates = dates
        self.note = words.isEmpty ? nil : words
        cardOk = CrewDayChargeOk(shown)
    }

    private enum CodingKeys: String, CodingKey {
        case dates, note, yes
        case cardOk = "card_ok"
    }
}

/// `POST /homes/:id/ask-date-answer`: a day and its hours, or a no.
struct CrewDayDateAnswerBody: Encodable, Hashable {
    let id: String
    var date: String?
    var windowStart: String?
    var windowEnd: String?
    var isNo: Bool?
    private(set) var note: String?

    init(id: String) {
        self.id = id
    }

    mutating func setNote(_ text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        note = words.isEmpty ? nil : words
    }

    private enum CodingKeys: String, CodingKey {
        case id, date, note
        case isNo = "no"
        case windowStart = "window_start"
        case windowEnd = "window_end"
    }
}
