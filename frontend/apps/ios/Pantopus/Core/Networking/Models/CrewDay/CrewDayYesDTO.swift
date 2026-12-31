//
//  CrewDayYesDTO.swift
//  Pantopus
//
//  A home's yes to a hold or a charge (`backend/services/crewDay/paymentYes.js`): the server's sentence stands beside the
//  button, and the tap sends back what it was about. Where anything of it changed, nothing is asked of the card.
//

import Foundation

/// `visit.yes`: one entry for each way that is offered now. Nil from an older server.
struct CrewDayYesDTO: Decodable, Hashable {
    /// Another card for this visit.
    @KeptPart var card: CrewDayYesTerms?
}

/// What one tap agrees to at the bank. A part that can't be read leaves the whole of it out.
struct CrewDayYesTerms: Decodable, Hashable {
    /// A code of the server's. It never goes back unless `text` was shown.
    let shown: String
    let totalCents: Int
    /// "Hold $217.60 on this card. The hold on Visa ending 4242 is let go first."
    let text: String

    private enum CodingKeys: String, CodingKey {
        case shown, text
        case totalCents = "total_cents"
    }
}

/// The yes itself: to exactly the terms that stood beside the button.
struct CrewDayYes: Encodable, Hashable {
    let shown: String
    let totalCents: Int

    init?(_ terms: CrewDayYesTerms?) {
        guard let terms, !terms.shown.isEmpty, !terms.text.isEmpty else { return nil }
        shown = terms.shown
        totalCents = terms.totalCents
    }

    private enum CodingKeys: String, CodingKey {
        case shown
        case totalCents = "total_cents"
    }
}

/// `POST /visits/:id/card`. Without `yes` only for a server that asks for none.
struct CrewDayCardBody: Encodable, Hashable {
    let setupIntentId: String
    let yes: CrewDayYes?

    private enum CodingKeys: String, CodingKey {
        case yes
        case setupIntentId = "setup_intent_id"
    }
}
