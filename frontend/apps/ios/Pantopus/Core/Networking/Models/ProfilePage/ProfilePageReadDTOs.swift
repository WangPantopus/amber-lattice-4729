//
//  ProfilePageReadDTOs.swift
//  Pantopus
//
//  A month, a piece and the share settings of the profile with sources (CONTRACT.md v1 §5, §6).
//

import Foundation

// MARK: - Month and piece reads (§5)

public struct ProfileMonthDTO: Decodable, Sendable, Hashable {
    public let month: String
    public let title: String
    public let subtitle: String?
    public let lines: [ProfilePageLineDTO]

    enum CodingKeys: String, CodingKey {
        case month, title, subtitle, lines
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        month = try c.decode(String.self, forKey: .month)
        title = (try? c.decode(String.self, forKey: .title)) ?? month
        subtitle = try? c.decodeIfPresent(String.self, forKey: .subtitle)
        lines = ((try? c.decodeIfPresent([Lossy<ProfilePageLineDTO>].self, forKey: .lines)) ?? []).compactMap(\.value)
    }
}

public struct ProfilePieceReadDTO: Decodable, Sendable, Hashable {
    /// A photo, video or document on a piece (P2.2 `attachments`; v1's `media` read the same way).
    public struct Attachment: Decodable, Sendable, Hashable {
        public let id: String?
        /// photo | video | document
        public let kind: String
        public let url: String
        public let thumbnailURL: String?
        public let title: String?
        public let detail: String?

        enum CodingKeys: String, CodingKey {
            case id, kind, url, title, detail
            case thumbnailURL = "thumbnail_url"
        }
    }

    /// A link on a piece, as a card of words (P2.4): never a picture from the page.
    public struct LinkCard: Decodable, Sendable, Hashable {
        public let id: String?
        public let url: String
        public let site: String?
        /// site | video | code | app | article | paper
        public let kind: String?
        public let title: String?
        public let description: String?
        public let ink: String
        public let how: String?
        /// The owner's card only: false where a page can't be proven theirs (an encyclopedia, a wiki).
        public let provable: Bool
        /// The owner's card only, and only where the server can ask the link's site: signing in there proves the page.
        public let signIn: SignIn?

        /// The other way to prove a page: signing in to the site it is on.
        public struct SignIn: Decodable, Sendable, Hashable {
            public struct Terms: Decodable, Sendable, Hashable {
                public let text: String
                public let url: String
            }

            /// "GitHub"
            public let name: String
            /// "Sign in to GitHub"
            public let text: String
            public let note: String?
            public let terms: Terms?
        }

        enum CodingKeys: String, CodingKey {
            case id, url, site, kind, title, description, ink, how, provable
            case signIn = "sign_in"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try? c.decodeIfPresent(String.self, forKey: .id)
            url = try c.decode(String.self, forKey: .url)
            site = try? c.decodeIfPresent(String.self, forKey: .site)
            kind = try? c.decodeIfPresent(String.self, forKey: .kind)
            title = try? c.decodeIfPresent(String.self, forKey: .title)
            description = try? c.decodeIfPresent(String.self, forKey: .description)
            ink = (try? c.decodeIfPresent(String.self, forKey: .ink)) ?? "said"
            how = try? c.decodeIfPresent(String.self, forKey: .how)
            provable = (try? c.decodeIfPresent(Bool.self, forKey: .provable)) ?? true
            signIn = try? c.decodeIfPresent(SignIn.self, forKey: .signIn)
        }
    }

    public struct Piece: Decodable, Sendable, Hashable {
        public let summary: ProfilePieceDTO
        /// The person's own words, Said.
        public let description: ProfilePageLineDTO?
        /// Each source its own line (board 8's "How we know"); empty from a phase 1 server.
        public let howWeKnow: [ProfilePageLineDTO]
        /// The skills it shows, at most five.
        public let showsCan: [String]
        public let attachments: [Attachment]
        public let links: [LinkCard]
        /// Reviews from the job it started from ("What Dan wrote"), each with its `who` and `when`.
        public let written: [ProfilePageLineDTO]
        public let keptOnce: String?
        /// The owner's view only: how the piece will show, as the server words it.
        public let howItWillShow: [String]
        /// "Who was on it" (P2.5): only with the server's `PROFILE_TIES` on; empty otherwise.
        public let credits: [ProfileCreditDTO]
        /// The owner's own part on the piece ("Lead carpenter").
        public let ownerRole: String?
        /// The owner's view: the other party of the job or plan it started from, to name.
        public let suggestedCredits: [ProfileSuggestedCreditDTO]

        enum CodingKeys: String, CodingKey {
            case description, media, links, skills, attachments, written
            case howWeKnow = "how_we_know"
            case showsCan = "shows_can"
            case keptOnce = "kept_once"
            case howItWillShow = "how_it_will_show"
            case credits
            case ownerRole = "owner_role"
            case suggestedCredits = "suggested_credits"
        }

        public init(from decoder: any Decoder) throws {
            summary = try ProfilePieceDTO(from: decoder)
            let c = try decoder.container(keyedBy: CodingKeys.self)
            func list<T: Decodable & Sendable>(_ key: CodingKeys) -> [T] {
                ((try? c.decodeIfPresent([Lossy<T>].self, forKey: key)) ?? []).compactMap(\.value)
            }
            description = try? c.decodeIfPresent(ProfilePageLineDTO.self, forKey: .description)
            howWeKnow = list(.howWeKnow)
            let shows: [String] = (try? c.decodeIfPresent([String].self, forKey: .showsCan)) ?? []
            showsCan = shows.isEmpty ? ((try? c.decodeIfPresent([String].self, forKey: .skills)) ?? []) : shows
            let attached: [Attachment] = list(.attachments)
            // A phase 1 server sends `media` (kind, url, thumbnail) in place of `attachments`.
            attachments = attached.isEmpty ? list(.media) : attached
            links = list(.links)
            written = list(.written)
            keptOnce = try? c.decodeIfPresent(String.self, forKey: .keptOnce)
            howItWillShow = (try? c.decodeIfPresent([String].self, forKey: .howItWillShow)) ?? []
            credits = list(.credits)
            ownerRole = try? c.decodeIfPresent(String.self, forKey: .ownerRole)
            suggestedCredits = list(.suggestedCredits)
        }
    }

    public let piece: Piece
}

// MARK: - Share (§6)

public struct ProfileShareDTO: Decodable, Sendable, Hashable {
    public struct Part: Decodable, Sendable, Hashable {
        public let key: String
        /// anyone | members | connections, or a distance (nearby | town | city | region | country | world) for an app
        /// that names `distances` (P5.1).
        public let setting: String
        public let hasContent: Bool
        /// The settings it may take, closest first (board 15): sent only to an app that names `distances`. The city's
        /// list stops at `world` (it never goes wider than people signed in).
        public let choices: [String]?

        enum CodingKeys: String, CodingKey {
            case key, setting, choices
            case hasContent = "has_content"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            setting = (try? c.decode(String.self, forKey: .setting)) ?? "members"
            hasContent = (try? c.decode(Bool.self, forKey: .hasContent)) ?? true
            let choices = try? c.decodeIfPresent([String].self, forKey: .choices)
            self.choices = choices?.isEmpty == false ? choices : nil
        }
    }

    public let username: String
    public let usernameIsMadeUp: Bool
    public let url: URL?
    public let saved: Bool
    public let parts: [Part]
    public let searchEngines: Bool
    /// anyone | connections | none
    public let cityLimit: String?
    public let visitor: ProfilePageDTO?
    /// Links for one purpose (v1.3): nil while the server's `PROFILE_LINKS` is off (no section is drawn).
    public let linksEnabled: Bool?
    public let links: [ProfileShareLinkDTO]
    /// The Work pieces a link can be given (P6.2), in the page's order; empty, no chooser.
    public let linkPieces: [ProfileLinkPieceDTO]
    /// Said before a save that picks a piece kept narrower than anyone with the link.
    public let linkPiecesNote: String?
    /// False only on a server where a private profile's links don't open (v1.4); always true from v1.6.
    public let linksOpen: Bool
    /// A plain note for the owner when their profile isn't open to visitors (v1.6); nil when it is.
    public let linksNote: String?
    /// The Work row's "12 of your 18 pieces" (P2.5): pieces open to anyone, of all shown ones.
    public let workPieces: WorkPieces?
    /// "Let people name me on their work" (P2.5); nil while the server's `PROFILE_TIES` is off (no switch is drawn).
    public let tiesEnabled: Bool?
    /// "Let people write lines about me" (P3.2); nil while the server sends none (no switch is drawn).
    public let knownForEnabled: Bool?
    /// "Let people leave me a card" (P3.3); nil while the server sends none.
    public let cardsEnabled: Bool?
    /// "Let people shake hands with me" (P4.5); nil while the server sends none.
    public let handshakesEnabled: Bool?
    /// "Let people ask about my record" (P5.3); nil while the server sends none.
    public let askEnabled: Bool?

    public struct WorkPieces: Decodable, Sendable, Hashable {
        public let shown: Int
        public let total: Int
    }

    enum CodingKeys: String, CodingKey {
        case username, url, saved, parts, visitor
        case usernameIsMadeUp = "username_is_made_up"
        case searchEngines = "search_engines"
        case cityLimit = "city_limit"
        case linksEnabled = "links_enabled"
        case links
        case linkPieces = "link_pieces"
        case linkPiecesNote = "link_pieces_note"
        case linksOpen = "links_open"
        case linksNote = "links_note"
        case workPieces = "work_pieces"
        case tiesEnabled = "ties_enabled"
        case knownForEnabled = "known_for_enabled"
        case cardsEnabled = "cards_enabled"
        case handshakesEnabled = "handshakes_enabled"
        case askEnabled = "ask_enabled"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        username = (try? c.decode(String.self, forKey: .username)) ?? ""
        usernameIsMadeUp = (try? c.decode(Bool.self, forKey: .usernameIsMadeUp)) ?? false
        url = (try? c.decodeIfPresent(String.self, forKey: .url)).flatMap { $0.flatMap(URL.init(string:)) }
        saved = (try? c.decode(Bool.self, forKey: .saved)) ?? false
        parts = ((try? c.decodeIfPresent([Lossy<Part>].self, forKey: .parts)) ?? []).compactMap(\.value)
        searchEngines = (try? c.decode(Bool.self, forKey: .searchEngines)) ?? false
        cityLimit = try? c.decodeIfPresent(String.self, forKey: .cityLimit)
        visitor = try? c.decodeIfPresent(ProfilePageDTO.self, forKey: .visitor)
        linksEnabled = try? c.decodeIfPresent(Bool.self, forKey: .linksEnabled)
        links = ((try? c.decodeIfPresent([Lossy<ProfileShareLinkDTO>].self, forKey: .links)) ?? []).compactMap(\.value)
        linkPieces = ((try? c.decodeIfPresent([Lossy<ProfileLinkPieceDTO>].self, forKey: .linkPieces)) ?? []).compactMap(\.value)
        linkPiecesNote = try? c.decodeIfPresent(String.self, forKey: .linkPiecesNote)
        linksOpen = (try? c.decodeIfPresent(Bool.self, forKey: .linksOpen)) ?? true
        linksNote = try? c.decodeIfPresent(String.self, forKey: .linksNote)
        workPieces = try? c.decodeIfPresent(WorkPieces.self, forKey: .workPieces)
        tiesEnabled = try? c.decodeIfPresent(Bool.self, forKey: .tiesEnabled)
        knownForEnabled = try? c.decodeIfPresent(Bool.self, forKey: .knownForEnabled)
        cardsEnabled = try? c.decodeIfPresent(Bool.self, forKey: .cardsEnabled)
        handshakesEnabled = try? c.decodeIfPresent(Bool.self, forKey: .handshakesEnabled)
        askEnabled = try? c.decodeIfPresent(Bool.self, forKey: .askEnabled)
    }
}
