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
    /// Asking for another date, or, while the crew has agreed to one, the yes to exactly that.
    @KeptPart var date: CrewDayYesTerms?
    /// Picking one of the crew's dates.
    @KeptPart var newDate: CrewDayYesByDate?

    private enum CodingKeys: String, CodingKey {
        case card, date
        case newDate = "new_date"
    }
}

/// The terms of each date, by its day. One that can't be read is missing, the others stay.
struct CrewDayYesByDate: Decodable, Hashable {
    private let terms: [String: CrewDayYesTerms]

    private struct Tried: Decodable {
        let terms: CrewDayYesTerms?

        init(from decoder: any Decoder) throws {
            terms = try? CrewDayYesTerms(from: decoder)
        }
    }

    init(from decoder: any Decoder) throws {
        terms = try decoder.singleValueContainer().decode([String: Tried].self).compactMapValues(\.terms)
    }

    subscript(_ day: String) -> CrewDayYesTerms? {
        terms[day]
    }
}

/// What one tap agrees to at the bank. A part that can't be read leaves the whole of it out.
struct CrewDayYesTerms: Decodable, Hashable {
    /// A code of the server's. It never goes back unless `text` was shown.
    let shown: String
    let totalCents: Int
    @KeptPart var currency: String?
    /// "Hold $217.60 on this card. The hold on Visa ending 4242 is let go first."
    let text: String

    private enum CodingKeys: String, CodingKey {
        case shown, text, currency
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

/// `POST /visits/:id/card-setup`: the version of a price with the tax on top goes with it, before that is reserved.
struct CrewDayCardSetupBody: Encodable {
    let device: [String: String]?
    let packageRevision: String?

    private enum CodingKeys: String, CodingKey {
        case device
        case packageRevision = "package_revision"
    }
}

/// `POST /visits/:id/new-date`: one of the crew's dates with the yes beside it, or `cancel`.
struct CrewDayNewDateBody: Encodable, Hashable {
    let proposalId: String
    let choice: String
    var yes: CrewDayYes?

    private enum CodingKeys: String, CodingKey {
        case choice, yes
        case proposalId = "proposal_id"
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
