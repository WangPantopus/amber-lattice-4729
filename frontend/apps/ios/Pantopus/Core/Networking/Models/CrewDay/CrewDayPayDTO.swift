//
//  CrewDayPayDTO.swift
//  Pantopus
//
//  A tap that asks a card anew (`backend/services/crewDay/again.js`): the hold ended before the money was taken, or the price
//  went down. The server writes the sentence, and a charge needs the household's yes to exactly that sum on that card.
//

import Foundation

/// What stands beside the tap. A part that can't be read leaves the whole of it out, and then nothing is approved.
struct CrewDayPayDTO: Decodable, Hashable {
    let totalCents: Int
    @KeptPart var cardLast4: String?
    /// "Pay $217.60".
    let button: String
    /// "Pay $217.60 with Visa ending 4242. Your bank ended the earlier hold, so nothing was charged."
    let text: String
    /// Which tap it stands beside: `pay`, `looks_good` or `answer`. None in a crew's offer, whose accept it is.
    @Kept var with: String

    private enum CodingKeys: String, CodingKey {
        case button, text, with
        case totalCents = "total_cents"
        case cardLast4 = "card_last4"
    }
}

/// "Your first payment went through on your Visa ending 1234. The new card wasn't used."
struct CrewDayFirstPaymentDTO: Decodable, Hashable {
    let text: String
}

/// "This person read this sum and this card." Made only from the sentence that was on the screen, for the tap beside it.
struct CrewDayChargeOk: Encodable, Hashable {
    let totalCents: Int
    let cardLast4: String?

    init?(_ shown: CrewDayPayDTO?) {
        guard let shown, !shown.text.isEmpty else { return nil }
        totalCents = shown.totalCents
        cardLast4 = shown.cardLast4
    }

    init?(_ shown: CrewDayCanAskDateDTO) {
        guard let total = shown.totalCents, let text = shown.cardText, !text.isEmpty else { return nil }
        totalCents = total
        cardLast4 = shown.cardLast4
    }

    init?(_ shown: CrewDayAskDTO.Card) {
        guard !shown.text.isEmpty else { return nil }
        totalCents = shown.totalCents
        cardLast4 = shown.cardLast4
    }

    private enum CodingKeys: String, CodingKey {
        case totalCents = "total_cents"
        case cardLast4 = "card_last4"
    }
}

/// A step that pays, with its yes; without one nothing is charged and the payment waits.
struct CrewDayChargeBody: Encodable, Hashable {
    let chargeOk: CrewDayChargeOk?

    private enum CodingKeys: String, CodingKey {
        case chargeOk = "charge_ok"
    }
}

extension CrewDayVisitDTO {
    /// The sentence for this tap, where it needs one. The page shows it beside the same tap.
    func payBeside(_ tap: String) -> CrewDayPayDTO? {
        !waitsForBank && pay?.with == tap ? pay : nil
    }
}
