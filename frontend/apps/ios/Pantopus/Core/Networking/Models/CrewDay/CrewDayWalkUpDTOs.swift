//
//  CrewDayWalkUpDTOs.swift
//  Pantopus
//
//  Joining on the day itself, for a household (`backend/services/crewDay/walkUp.js`): on the invitation, and on its visit.
//

import Foundation

/// On an invitation whose crew is on the street today. Nil where the day isn't about that.
struct CrewDayTodayDTO: Decodable, Hashable {
    /// One more visit still fits.
    @Kept var open: Bool
    @Kept var title: String
    @Kept var text: String
    @Kept var untilText: String
    /// The kinds of home that can join without the crew looking first.
    @Kept var optionIds: [String]

    private enum CodingKeys: String, CodingKey {
        case open, title, text
        case untilText = "until_text"
        case optionIds = "option_ids"
    }
}

struct CrewDayWalkUpDTO: Decodable, Hashable {
    /// `price`, `asking` while the card is asked, `joined` or `closed`.
    @Kept var state: String
    @KeptPart var totalCents: Int?
    @KeptPart var cardText: String?
    @KeptPart var title: String?
    @KeptPart var arrivesText: String?
    @KeptPart var doneByText: String?
    @Kept var text: String
    /// What the household ticks for a hold right now.
    @KeptPart var consentText: String?

    private enum CodingKeys: String, CodingKey {
        case state, title, text
        case totalCents = "total_cents"
        case cardText = "card_text"
        case arrivesText = "arrives_text"
        case doneByText = "done_by_text"
        case consentText = "consent_text"
    }
}
