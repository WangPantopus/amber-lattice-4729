//
//  ProfileShareLinkDTOs.swift
//  Pantopus
//
//  Links for one purpose (CONTRACT.md v1.3): a link with its own parts, an end
//  date and a switch, that counts how often it was opened and the last day,
//  never by whom. Behind the backend's `PROFILE_LINKS`; when it's off the
//  share read carries no `links` and the app draws no section.
//

import Foundation

public struct ProfileShareLinkDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    /// The link with its key. Shown only to the owner; never in logs, chat or screenshots.
    public let url: URL?
    public let parts: [String: Bool]
    /// The Work pieces chosen for it that show now (P6.1); nil, every piece it may show.
    public let pieces: [String]?
    /// "2026-12-31": works through that Pacific day; nil, no end.
    public let endsOn: String?
    public let switchedOff: Bool
    public let live: Bool
    public let opens: Int
    public let lastOpenedOn: String?

    enum CodingKeys: String, CodingKey {
        case id, name, url, parts, pieces, live, opens
        case endsOn = "ends_on"
        case switchedOff = "switched_off"
        case lastOpenedOn = "last_opened_on"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        url = (try? c.decodeIfPresent(String.self, forKey: .url)).flatMap { $0.flatMap(URL.init(string:)) }
        parts = (try? c.decodeIfPresent([String: Bool].self, forKey: .parts)) ?? [:]
        pieces = try? c.decodeIfPresent([String].self, forKey: .pieces)
        endsOn = try? c.decodeIfPresent(String.self, forKey: .endsOn)
        switchedOff = (try? c.decode(Bool.self, forKey: .switchedOff)) ?? false
        live = (try? c.decode(Bool.self, forKey: .live)) ?? false
        opens = (try? c.decode(Int.self, forKey: .opens)) ?? 0
        lastOpenedOn = try? c.decodeIfPresent(String.self, forKey: .lastOpenedOn)
    }
}

/// A piece the chooser of a link for one purpose lists (CONTRACT.md P6.2).
public struct ProfileLinkPieceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let kind: String?
    public let year: String?
    public let coverURL: URL?
    /// The piece's own "who sees it": anyone | members | connections.
    public let audience: String
    /// Whose work it is, for a piece they signed.
    public let with: String?
    /// False: drawn with its note, but it can't be picked.
    public let canShow: Bool
    public let note: String?

    enum CodingKeys: String, CodingKey {
        case id, title, kind, year, audience, with, note
        case coverURL = "cover_url"
        case canShow = "can_show"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        year = try? c.decodeIfPresent(String.self, forKey: .year)
        coverURL = (try? c.decodeIfPresent(String.self, forKey: .coverURL)).flatMap { $0.flatMap(URL.init(string:)) }
        audience = (try? c.decode(String.self, forKey: .audience)) ?? "anyone"
        with = try? c.decodeIfPresent(String.self, forKey: .with)
        canShow = (try? c.decode(Bool.self, forKey: .canShow)) ?? false
        note = try? c.decodeIfPresent(String.self, forKey: .note)
    }
}

/// The body of `POST /me/links` and `PATCH /me/links/:id`: keys left out are left as they are.
public struct ProfileShareLinkBody: Encodable, Sendable {
    public var name: String?
    public var parts: [String: Bool]?
    /// `.some(nil)`: every piece. Left out (nil), the choice stays as it is, so only a changed one is sent.
    public var pieces: [String]??
    /// `.some(nil)` clears the end date.
    public var endsOn: String??
    public var switchedOff: Bool?

    enum CodingKeys: String, CodingKey {
        case name, parts, pieces
        case endsOn = "ends_on"
        case switchedOff = "switched_off"
    }

    public init(
        name: String? = nil,
        parts: [String: Bool]? = nil,
        pieces: [String]?? = nil,
        endsOn: String?? = nil,
        switchedOff: Bool? = nil
    ) {
        self.name = name
        self.parts = parts
        self.pieces = pieces
        self.endsOn = endsOn
        self.switchedOff = switchedOff
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(parts, forKey: .parts)
        if let pieces {
            if let ids = pieces { try c.encode(ids, forKey: .pieces) } else { try c.encodeNil(forKey: .pieces) }
        }
        if let endsOn {
            if let day = endsOn { try c.encode(day, forKey: .endsOn) } else { try c.encodeNil(forKey: .endsOn) }
        }
        try c.encodeIfPresent(switchedOff, forKey: .switchedOff)
    }
}
