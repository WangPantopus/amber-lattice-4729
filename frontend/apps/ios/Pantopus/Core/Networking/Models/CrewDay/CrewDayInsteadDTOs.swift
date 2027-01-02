//
//  CrewDayInsteadDTOs.swift
//  Pantopus
//
//  Another open day of the same crew that a home may take in place of its own: the same visit, the same work, the same total and
//  never two holds. Empty while the server has it off.
//

import Foundation

struct CrewDayInsteadDTO: Decodable, Hashable, Identifiable {
    /// The other day's own code.
    let code: String
    let date: String
    let totalCents: Int
    @Kept var dateText: String
    @Kept var windowText: String
    /// "The same $217.60"
    @KeptPart var priceText: String?
    /// "This day goes ahead. Same work, same total."
    @KeptPart var text: String?
    /// What becomes of the hold; it stands beside the yes.
    let cardText: String
    /// What a yes to this day agrees to. A day that comes without one can't be taken, and isn't read.
    let yes: CrewDayYesTerms

    var id: String {
        code
    }

    /// Its yes is to the very sum and words that stand here. Any other day isn't shown.
    var isAsShown: Bool {
        !yes.shown.isEmpty && !cardText.isEmpty && yes.totalCents == totalCents && yes.text == cardText
    }

    private enum CodingKeys: String, CodingKey {
        case code, date, text, yes
        case totalCents = "total_cents"
        case dateText = "date_text"
        case windowText = "window_text"
        case priceText = "price_text"
        case cardText = "card_text"
    }
}

/// `POST /visits/:id/instead`: the day, and the yes that stood beside it.
struct CrewDayInsteadBody: Encodable {
    private let code: String
    private let yes: CrewDayYes?

    init(_ day: CrewDayInsteadDTO) {
        code = day.code
        yes = CrewDayYes(day.yes)
    }
}

/// To the crew: one of its own days has room for homes that need another one. Nobody is moved by it.
struct CrewDayCouldGoDTO: Decodable, Hashable {
    @Kept var homes: Int
    @Kept var text: String
}
