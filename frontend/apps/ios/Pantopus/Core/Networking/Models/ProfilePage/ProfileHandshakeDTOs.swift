//
//  ProfileHandshakeDTOs.swift
//  Pantopus
//
//  Phase 4 of the profile with sources (CONTRACT.md "# Phase 4", P4.1–P4.6): the handshake, "Met in person" and the
//  printed card. A handshake is two people with verified homes confirming on their own phones that they met: one
//  shows a code that turns over every 20 seconds, the other's camera reads it, both say yes within two minutes. What
//  is kept: that they met, the day, and the city when both homes are in the same one. Never an address, a time of
//  day or anyone else.
//

import Foundation

/// The other person in a handshake: the name others see and their strongest line as their page shows it to you.
public struct ProfileHandshakePersonDTO: Decodable, Sendable, Hashable {
    public let userId: String?
    public let username: String?
    public let name: String?
    public let portraitURL: String?
    public let seenAs: String?

    enum CodingKeys: String, CodingKey {
        case username, name
        case userId = "user_id"
        case portraitURL = "portrait_url"
        case seenAs = "seen_as"
    }
}

/// A handshake that was made (board 19).
public struct ProfileMetDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let them: ProfileHandshakePersonDTO?
    /// The Pacific day it was made, `YYYY-MM-DD`.
    public let day: String?
    /// "You and Maria have met".
    public let text: String
    /// "Saturday, November 21, 2026 · Camas, WA" (the date alone when the two cities differ).
    public let detail: String?
    public let city: String?
    /// True for 24 hours after it was made: DELETE is then an undo; after that, a remove.
    public let canUndo: Bool

    enum CodingKeys: String, CodingKey {
        case id, them, day, text, detail, city
        case canUndo = "can_undo"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        them = try? c.decodeIfPresent(ProfileHandshakePersonDTO.self, forKey: .them)
        day = try? c.decodeIfPresent(String.self, forKey: .day)
        text = (try? c.decode(String.self, forKey: .text)) ?? "You have met"
        detail = try? c.decodeIfPresent(String.self, forKey: .detail)
        city = try? c.decodeIfPresent(String.self, forKey: .city)
        canUndo = (try? c.decodeIfPresent(Bool.self, forKey: .canUndo)) ?? false
    }
}

/// One handshake in progress, from the caller's side (P4.2).
public struct ProfileHandshakeOfferDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum Role: String, Sendable {
        case shower, reader
    }

    public enum State: String, Sendable {
        case showing, read
        case waitingForYou = "waiting_for_you"
        case waitingForThem = "waiting_for_them"
        case made, ended
    }

    public let id: String
    public let role: Role
    /// nil for a state this app doesn't know: the sheet reads again.
    public let state: State?
    /// The shower's code while "showing": drawn as a QR code exactly as sent.
    public let code: String?
    public let codeEndsAt: Date?
    public let endsAt: Date?
    public let them: ProfileHandshakePersonDTO?
    public let met: ProfileMetDTO?

    enum CodingKeys: String, CodingKey {
        case id, role, state, code, them, met
        case codeEndsAt = "code_ends_at"
        case endsAt = "ends_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        role = Role(rawValue: (try? c.decode(String.self, forKey: .role)) ?? "") ?? .shower
        state = (try? c.decode(String.self, forKey: .state)).flatMap(State.init(rawValue:))
        code = try? c.decodeIfPresent(String.self, forKey: .code)
        codeEndsAt = (try? c.decodeIfPresent(String.self, forKey: .codeEndsAt)).flatMap { $0.flatMap(Self.time) }
        endsAt = (try? c.decodeIfPresent(String.self, forKey: .endsAt)).flatMap { $0.flatMap(Self.time) }
        them = try? c.decodeIfPresent(ProfileHandshakePersonDTO.self, forKey: .them)
        met = try? c.decodeIfPresent(ProfileMetDTO.self, forKey: .met)
    }

    /// ISO 8601 with or without fractions of a second.
    static func time(_ text: String) -> Date? {
        let withFractions = ISO8601DateFormatter()
        withFractions.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFractions.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
}

/// `GET /me/handshakes`: the caller's own, newest first, by name; `open` is an unfinished one to come back to.
public struct ProfileMyHandshakesDTO: Decodable, Sendable, Hashable {
    public let handshakes: [ProfileMetDTO]
    public let count: Int
    public let open: ProfileHandshakeOfferDTO?

    enum CodingKeys: String, CodingKey {
        case handshakes, count, open
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        handshakes = ((try? c.decodeIfPresent([Lossy<ProfileMetDTO>].self, forKey: .handshakes)) ?? []).compactMap(\.value)
        count = (try? c.decode(Int.self, forKey: .count)) ?? handshakes.count
        open = try? c.decodeIfPresent(ProfileHandshakeOfferDTO.self, forKey: .open)
    }
}

/// `POST /me/handshakes`: from someone else's page, only that person can read the code.
public struct ProfileHandshakeStartBody: Encodable, Sendable {
    public let withUserId: String?

    enum CodingKeys: String, CodingKey {
        case withUserId = "with_user_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(withUserId, forKey: .withUserId)
    }
}

/// `POST /me/handshakes/read`: the text in the QR code, exactly as scanned.
public struct ProfileHandshakeReadBody: Encodable, Sendable {
    public let code: String
}

/// `PUT /me/share` with `handshakes_enabled` — "Let people shake hands with me".
public struct ProfileHandshakesEnabledBody: Encodable, Sendable {
    public let handshakesEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case handshakesEnabled = "handshakes_enabled"
    }
}
