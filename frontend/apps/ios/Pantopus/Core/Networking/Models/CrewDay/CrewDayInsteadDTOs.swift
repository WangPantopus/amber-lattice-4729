//
//  CrewDayInsteadDTOs.swift
//  Pantopus
//
//  Another open day of the same crew that a home may take in place of its own: the same visit, the same work, the same total and
//  never two holds. Empty while the server has it off.
//

import Foundation

struct CrewDayInsteadDTO: Decodable, Hashable, Identifiable {
    struct CardYes: Codable, Hashable {
        let totalCents: Int
        let cardLast4: String?

        private enum CodingKeys: String, CodingKey {
            case totalCents = "total_cents"
            case cardLast4 = "card_last4"
        }
    }

    /// The other day's own code.
    let code: String
    let date: String
    let windowStart: String
    let windowEnd: String
    let totalCents: Int
    @Kept var dateText: String
    @Kept var windowText: String
    /// "The same $217.60"
    @KeptPart var priceText: String?
    /// "This day goes ahead. Same work, same total."
    @KeptPart var text: String?
    /// `kept`, `again`, `now` or `later`.
    @KeptPart var hold: String?
    /// What becomes of the hold; it stands beside the yes.
    @KeptPart var cardText: String?
    /// There where the yes is also one to a new hold: it goes back as it came.
    @KeptPart var cardOk: CardYes?

    var id: String {
        code
    }

    private enum CodingKeys: String, CodingKey {
        case code, date, text, hold
        case windowStart = "window_start"
        case windowEnd = "window_end"
        case totalCents = "total_cents"
        case dateText = "date_text"
        case windowText = "window_text"
        case priceText = "price_text"
        case cardText = "card_text"
        case cardOk = "card_ok"
    }
}

/// The home's yes to exactly the day, the hours, the total and the card it was shown.
struct CrewDayInsteadBody: Encodable {
    private struct Consent: Encodable {
        let date: String
        let windowStart: String
        let windowEnd: String
        let totalCents: Int
        let hold: String?
        let cardText: String?

        private enum CodingKeys: String, CodingKey {
            case date, hold
            case windowStart = "window_start"
            case windowEnd = "window_end"
            case totalCents = "total_cents"
            case cardText = "card_text"
        }
    }

    private let code: String
    private let consent: Consent
    private let cardOk: CrewDayInsteadDTO.CardYes?

    init(_ day: CrewDayInsteadDTO) {
        code = day.code
        consent = Consent(
            date: day.date,
            windowStart: day.windowStart,
            windowEnd: day.windowEnd,
            totalCents: day.totalCents,
            hold: day.hold,
            cardText: day.cardText
        )
        cardOk = day.cardOk
    }

    private enum CodingKeys: String, CodingKey {
        case code, consent
        case cardOk = "card_ok"
    }
}

/// To the crew: one of its own days has room for homes that need another one. Nobody is moved by it.
struct CrewDayCouldGoDTO: Decodable, Hashable {
    @Kept var homes: Int
    @Kept var text: String
}
