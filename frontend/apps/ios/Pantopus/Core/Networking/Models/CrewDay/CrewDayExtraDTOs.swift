//
//  CrewDayExtraDTOs.swift
//  Pantopus
//
//  Extra work (`backend/services/crewDay/extras.js`): what the crew proposes, a worker's note to whoever may price it, and
//  how the last proposal ended. The server's clock decides when one runs out, and no answer is never a yes.
//

import Foundation

/// A proposal waiting for the household. For a crew member who sees no money its amounts read as nothing.
struct CrewDayExtraDTO: Decodable, Hashable {
    @Kept var id: String
    @Kept var description: String
    @Kept var amountCents: Int
    @Kept var totalCents: Int
    /// How much longer the crew stays for it.
    @KeptPart var minutes: Int?
    @KeptList var photos: [CrewDayPhotoDTO]
    /// What the card is asked for beside its first hold, and the tax inside it.
    @KeptPart var additionalCents: Int?
    @KeptPart var additionalTaxCents: Int?
    /// What approving it does to the card.
    @KeptPart var holdText: String?
    @KeptPart var expiresAt: String?
    @KeptPart var expiresText: String?
    /// The server's time as it answered: what is left is counted from it, never from the phone's own clock.
    @KeptPart var serverNow: String?
    /// False while the bank hasn't answered about the yes to it. Nil from an older server.
    @KeptPart var canDecline: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, description, minutes, photos
        case canDecline = "can_decline"
        case amountCents = "amount_cents"
        case totalCents = "total_cents"
        case additionalCents = "additional_cents"
        case additionalTaxCents = "additional_tax_cents"
        case holdText = "hold_text"
        case expiresAt = "expires_at"
        case expiresText = "expires_text"
        case serverNow = "server_now"
    }

    /// Seconds left when it was read; nil from a server that sets no end.
    var secondsLeft: TimeInterval? {
        guard let ends = StorefrontTime.date(expiresAt), let now = StorefrontTime.date(serverNow) else { return nil }
        return ends.timeIntervalSince(now)
    }
}

/// How the last proposal ended, in the server's words.
struct CrewDayExtraLastDTO: Decodable, Hashable {
    @Kept var id: String
    /// `approved`, `declined`, `withdrawn` or `expired`.
    @Kept var status: String
    @Kept var text: String
}

/// An extra the home took, as it stands now.
struct CrewDayTakenExtraDTO: Decodable, Hashable {
    @Kept var label: String
    /// `released` once it isn't part of the visit any more.
    @Kept var state: String
}

/// What a worker found and may not price: the household never sees it.
struct CrewDayExtraNoteDTO: Decodable, Hashable {
    @Kept var description: String
    @KeptPart var minutes: Int?
    @KeptList var photos: [CrewDayPhotoDTO]
    @KeptPart var byName: String?

    private enum CodingKeys: String, CodingKey {
        case description, minutes, photos
        case byName = "by_name"
    }
}

/// Extra work as a crew sends it: with its price for the household, or without one for a manager.
struct CrewDayExtraBody: Encodable, Hashable {
    let description: String
    var amountCents: Int?
    let minutes: Int?
    let photoPaths: [String]?

    private enum CodingKeys: String, CodingKey {
        case description, minutes
        case amountCents = "amount_cents"
        case photoPaths = "photo_paths"
    }
}
