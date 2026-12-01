//
//  ProfileKnownForDTOs.swift
//  Pantopus
//
//  Phase 3 of the profile with sources (CONTRACT.md "# Phase 3", P3.1–P3.4): Known for lines and writing one, the
//  person's own "Lines for you", doors and "Leave your card", "Cards left for you", and the shelf. Every read is
//  forgiving, as the rest of the page: a key the app doesn't know is skipped.
//

import Foundation

// MARK: - Known for (P3.2)

/// A Known-for line: a line (§3.4) with its id, what it is tied to and, where the viewer has a say, its state.
public struct ProfileKnownForLineDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct TiedTo: Decodable, Sendable, Hashable {
        /// gig | plan | train | piece | role
        public let kind: String?
        public let id: String?
        public let text: String?
    }

    public let line: ProfilePageLineDTO
    /// The line's own id (to show, hide, put on top, take back); a line without one is drawn but can't be changed.
    public let lineId: String?
    public let tiedTo: TiedTo?
    public let onTop: Bool
    /// The person's own lists only: waiting | shown | hidden.
    public let status: String?
    /// The writer's own line: they can take it back. It never says whether it is shown, waiting or hidden.
    public let canTakeBack: Bool

    public var id: String {
        lineId ?? "\(line.text)|\(line.how)"
    }

    enum CodingKeys: String, CodingKey {
        case id, status, mine
        case tiedTo = "tied_to"
        case onTop = "on_top"
    }

    private struct Mine: Decodable {
        let takeBack: Bool?

        enum CodingKeys: String, CodingKey {
            case takeBack = "take_back"
        }
    }

    public init(from decoder: any Decoder) throws {
        line = try ProfilePageLineDTO(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lineId = try? c.decodeIfPresent(String.self, forKey: .id)
        tiedTo = try? c.decodeIfPresent(TiedTo.self, forKey: .tiedTo)
        onTop = (try? c.decodeIfPresent(Bool.self, forKey: .onTop)) ?? false
        status = try? c.decodeIfPresent(String.self, forKey: .status)
        canTakeBack = ((try? c.decodeIfPresent(Mine.self, forKey: .mine))?.takeBack) == true
    }

    /// What a tap on "Tied to …" opens, where this viewer may open it: a piece of this page, a plan, a Support Train.
    public var tiedLink: ProfilePageLinkDTO? {
        guard let tiedTo, let id = tiedTo.id, !id.isEmpty else { return nil }
        switch tiedTo.kind {
        case "piece": return .piece(id: id)
        case "plan": return .plan(id: id)
        case "train": return .supportTrain(id: id)
        default: return nil
        }
    }
}

/// "Write a line about Maria": only for a viewer the server lets write (P3.2's `write`, or the `known_for_write` block).
public struct ProfileKnownForWriteDTO: Decodable, Sendable, Hashable {
    public let text: String
    public let leftThisYear: Int?
    public let of: Int?

    enum CodingKeys: String, CodingKey {
        case text, of
        case leftThisYear = "left_this_year"
    }
}

/// `GET …/:username/known-for` and `…/id/:id/known-for`: the shown lines, the "on top" ones first.
public struct ProfileKnownForListDTO: Decodable, Sendable, Hashable {
    public let lines: [ProfileKnownForLineDTO]

    enum CodingKeys: String, CodingKey {
        case lines
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = ((try? c.decodeIfPresent([Lossy<ProfileKnownForLineDTO>].self, forKey: .lines)) ?? []).compactMap(\.value)
    }
}

/// `GET /me/known-for`: every line the person has, with its state, and which are on top.
public struct ProfileMyKnownForDTO: Decodable, Sendable, Hashable {
    public let lines: [ProfileKnownForLineDTO]
    public let onTop: [String]

    enum CodingKeys: String, CodingKey {
        case lines
        case onTop = "on_top"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = ((try? c.decodeIfPresent([Lossy<ProfileKnownForLineDTO>].self, forKey: .lines)) ?? []).compactMap(\.value)
        onTop = (try? c.decodeIfPresent([String].self, forKey: .onTop)) ?? []
    }
}

/// `GET …/:username/known-for/write`: why this viewer may write, how many lines are left this year, the longest line.
public struct ProfileKnownForSheetDTO: Decodable, Sendable, Hashable {
    public struct Reason: Decodable, Sendable, Hashable, Identifiable {
        public let kind: String
        public let reasonId: String
        public let text: String

        public var id: String {
            "\(kind):\(reasonId)"
        }

        enum CodingKeys: String, CodingKey {
            case kind, text
            case reasonId = "id"
        }
    }

    public let reasons: [Reason]
    public let leftThisYear: Int
    public let of: Int
    public let maxChars: Int

    enum CodingKeys: String, CodingKey {
        case reasons, of
        case leftThisYear = "left_this_year"
        case maxChars = "max_chars"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reasons = ((try? c.decodeIfPresent([Lossy<Reason>].self, forKey: .reasons)) ?? []).compactMap(\.value)
        leftThisYear = (try? c.decode(Int.self, forKey: .leftThisYear)) ?? 0
        of = (try? c.decode(Int.self, forKey: .of)) ?? 12
        maxChars = max(1, (try? c.decode(Int.self, forKey: .maxChars)) ?? 120)
    }
}

/// `POST …/:username/known-for`.
public struct ProfileKnownForWriteBody: Encodable, Sendable {
    public struct Reason: Encodable, Sendable {
        public let kind: String
        public let id: String
    }

    public let text: String
    public let reason: Reason
    public let showNameOnLinks: Bool

    enum CodingKeys: String, CodingKey {
        case text, reason
        case showNameOnLinks = "show_name_on_links"
    }
}

/// `PUT /me/known-for/on-top`.
public struct ProfileKnownForOnTopBody: Encodable, Sendable {
    public let ids: [String]
}

/// `PUT /me/share` with `known_for_enabled` — "Let people write lines about me".
public struct ProfileKnownForEnabledBody: Encodable, Sendable {
    public let knownForEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case knownForEnabled = "known_for_enabled"
    }
}

// MARK: - Doors and cards (P3.3)

/// `PUT /me/share` with `cards_enabled` — "Let people leave me a card".
public struct ProfileCardsEnabledBody: Encodable, Sendable {
    public let cardsEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case cardsEnabled = "cards_enabled"
    }
}

/// One of the person's own doors as kept (`GET /me/doors`): the end of its sentence and who it is open to.
public struct ProfileDoorSettingDTO: Codable, Sendable, Hashable {
    /// hire | ask | borrow | invite | send_card
    public let key: String
    /// The end of the sentence ("carpentry and repairs"); none for `send_card`.
    public let end: String?
    /// anyone | connections
    public let openTo: String

    public init(key: String, end: String?, openTo: String) {
        self.key = key
        self.end = end
        self.openTo = openTo
    }

    enum CodingKeys: String, CodingKey {
        case key, end
        case openTo = "open_to"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        end = try? c.decodeIfPresent(String.self, forKey: .end)
        openTo = (try? c.decode(String.self, forKey: .openTo)) == "connections" ? "connections" : "anyone"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encodeIfPresent(end, forKey: .end)
        try c.encode(openTo, forKey: .openTo)
    }
}

/// `GET` / `PUT /me/doors`.
public struct ProfileMyDoorsDTO: Decodable, Sendable, Hashable {
    public let doors: [ProfileDoorSettingDTO]

    enum CodingKeys: String, CodingKey {
        case doors
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        doors = ((try? c.decodeIfPresent([Lossy<ProfileDoorSettingDTO>].self, forKey: .doors)) ?? []).compactMap(\.value)
    }
}

public struct ProfileDoorsBody: Encodable, Sendable {
    public let doors: [ProfileDoorSettingDTO]
}

/// A card someone left the person (`cards` block, `GET /me/cards`).
public struct ProfileCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct From: Decodable, Sendable, Hashable {
        public let name: String?
        public let userId: String?
        public let username: String?
        public let portraitURL: String?
        /// The visitor's strongest line as their page shows it to the person; `GET /me/cards` fills it.
        public let seenAs: String?

        enum CodingKeys: String, CodingKey {
            case name, username
            case userId = "user_id"
            case portraitURL = "portrait_url"
            case seenAs = "seen_as"
        }
    }

    public let id: String
    public let from: From?
    /// The visitor's own words, when there are any: drawn in quotes under their name, never as Pantopus speaking.
    public let text: String?
    public let leftAt: String?
    public let writtenBack: Bool

    enum CodingKeys: String, CodingKey {
        case id, from, text
        case leftAt = "left_at"
        case writtenBack = "written_back"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        from = try? c.decodeIfPresent(From.self, forKey: .from)
        text = (try? c.decodeIfPresent(String.self, forKey: .text)).flatMap { $0?.isEmpty == false ? $0 : nil }
        leftAt = try? c.decodeIfPresent(String.self, forKey: .leftAt)
        writtenBack = (try? c.decodeIfPresent(Bool.self, forKey: .writtenBack)) ?? false
    }
}

public struct ProfileCardsDTO: Decodable, Sendable, Hashable {
    public let cards: [ProfileCardDTO]

    enum CodingKeys: String, CodingKey {
        case cards
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cards = ((try? c.decodeIfPresent([Lossy<ProfileCardDTO>].self, forKey: .cards)) ?? []).compactMap(\.value)
    }
}

/// `GET …/:username/card`: the visitor as the person will see them, their last card in 30 days, the longest note.
public struct ProfileCardSheetDTO: Decodable, Sendable, Hashable {
    public struct You: Decodable, Sendable, Hashable {
        public let name: String?
        public let portraitURL: String?
        public let seenAs: String?

        enum CodingKeys: String, CodingKey {
            case name
            case portraitURL = "portrait_url"
            case seenAs = "seen_as"
        }
    }

    public let you: You?
    public let leftAt: String?
    public let maxChars: Int

    enum CodingKeys: String, CodingKey {
        case you
        case leftAt = "left_at"
        case maxChars = "max_chars"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        you = try? c.decodeIfPresent(You.self, forKey: .you)
        leftAt = try? c.decodeIfPresent(String.self, forKey: .leftAt)
        maxChars = max(1, (try? c.decode(Int.self, forKey: .maxChars)) ?? 120)
    }
}

/// `POST …/:username/card`.
public struct ProfileLeaveCardBody: Encodable, Sendable {
    public let text: String?

    public func encode(to encoder: any Encoder) throws {
        enum Keys: String, CodingKey { case text }
        var c = encoder.container(keyedBy: Keys.self)
        // `null` when there are no words: the card is a plain hello.
        try c.encode(text, forKey: .text)
    }
}

/// `POST /me/cards/:id/write-back`: the card is answered once; the link opens today's conversation.
public struct ProfileWriteBackDTO: Decodable, Sendable, Hashable {
    public let link: ProfilePageLinkDTO?
}

// MARK: - The shelf (P3.1)

/// `GET` / `PUT /me/shelf`.
public struct ProfileMyShelfDTO: Decodable, Sendable, Hashable {
    public let objects: [ProfileShelfObjectDTO]

    enum CodingKeys: String, CodingKey {
        case objects
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        objects = ((try? c.decodeIfPresent([Lossy<ProfileShelfObjectDTO>].self, forKey: .objects)) ?? []).compactMap(\.value)
    }
}

/// `PUT /me/shelf`: the whole shelf in order. A shelf object's id is its picture's file id.
public struct ProfileShelfBody: Encodable, Sendable {
    public struct Object: Encodable, Sendable {
        public let fileId: String
        public let caption: String

        enum CodingKeys: String, CodingKey {
            case caption
            case fileId = "file_id"
        }
    }

    public let objects: [Object]
}
