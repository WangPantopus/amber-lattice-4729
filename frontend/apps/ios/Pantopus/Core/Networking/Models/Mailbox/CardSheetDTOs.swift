//
//  CardSheetDTOs.swift
//  Pantopus
//
//  The sheet ("What's it for?"; the founder's pick of December 23, 2026,
//  docs/product/card-sheet-2026-12-23): every occasion there is a card for,
//  the ones only the search knows yet, and the words people type for them.
//  The list is the server's (`backend/services/cardSheet.js`), so a new
//  occasion, day or word needs no new build.
//

import Foundation

/// The body of `HolidayCardEndpoints.wanted`.
struct CardWantedBody: Encodable {
    struct Meta: Encodable {
        let page: String
        let wanted: String
    }

    let eventType: String
    let meta: Meta

    private enum CodingKeys: String, CodingKey {
        case eventType = "event_type"
        case meta
    }
}

/// `sheet` on `GET /api/mailbox/cards`, by the person's own clock. Kept on the phone as it came (`CardSheetStore`), so
/// the sheet opens at once and offline.
public struct CardSheetList: Codable, Sendable, Hashable {
    /// A named part of the sheet, whose place never changes: Any day, With care, Big moments, Days of the year.
    public struct Group: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
    }

    /// The picture on an occasion's real card, at the top of the sheet.
    public struct Picture: Codable, Sendable, Hashable {
        /// One of its own page's pictures (`/cards/<slug>?picture=<design>`).
        public let design: String
        /// What has to stand under it ("Picture made with AI").
        public let note: String?
    }

    /// The card with its sender's own picture on the front, while there can be one: made on the page of this `kind`.
    public struct OwnPicture: Codable, Sendable, Hashable {
        public let kind: String
        public let name: String
        public let line: String
    }

    /// An occasion with a card of its own: a stamp on the sheet.
    public struct Kind: Codable, Sendable, Hashable, Identifiable {
        public let kind: String
        /// The last part of its page's address (`/cards/<slug>`).
        public let slug: String
        public let name: String
        public let group: String
        /// The stamp's file, served by the website (`/holiday-cards/table/<stamp>`).
        public let stamp: String
        /// It can be made now; one between its seasons keeps its place.
        public let open: Bool
        public let line: String?
        /// For a hard day: never in Coming up.
        public let quiet: Bool?
        /// Somebody has died, and whoever a search names may be the one who did: no name goes along.
        public let mourns: Bool?
        /// Its next days, soonest first ("2027-02-14").
        public let days: [String]?
        /// What to say of a day that can fall on either of two.
        public let dayWords: [String: String]?
        /// From and to, for one with no single day.
        public let season: [[String]]?
        /// The last day it can be sent, which may be after its own.
        public let until: String?
        /// How many days ahead it stands in Coming up.
        public let lead: Int?
        /// A day most people keep.
        public let most: Bool?
        public let words: String?
        public let not: String?
        /// Who it's usually for (`Person.id`), a space between two.
        public let fits: String?
        public let picture: Picture?

        public var id: String {
            kind
        }

        private enum CodingKeys: String, CodingKey {
            case kind, slug, name, group, stamp, open, line, quiet, mourns, days, season, until, lead, most, words, not, fits, picture
            case dayWords = "day_words"
        }
    }

    /// An occasion the search knows and there is no card of its own for yet: `says` goes on the card for any occasion.
    public struct Later: Codable, Sendable, Hashable {
        public let kind: String
        public let name: String
        public let says: String?
        public let words: String?
        public let not: String?
        public let quiet: Bool?
        public let mourns: Bool?
    }

    /// Who a card is for: the words that name them, and what they are usually sent, most often first.
    public struct Person: Codable, Sendable, Hashable {
        public let id: String
        public let words: String
        /// The words that are what they're called, so they can go on the envelope ("Mom").
        public let name: String?
        public let usual: String
    }

    public let groups: [Group]
    public let kinds: [Kind]
    public let later: [Later]
    public let people: [Person]
    /// Words that say nothing of the occasion.
    public let filler: String
    /// Cards nobody writes on ("gift", "business").
    public let otherCards: String?
    public let ownPicture: OwnPicture?

    private enum CodingKeys: String, CodingKey {
        case groups, kinds, later, people, filler
        case otherCards = "other_cards"
        case ownPicture = "own_picture"
    }

    /// The card for any occasion, in its sender's own words.
    static let anyOccasion = "any_occasion"
    /// The one the app makes with its own screens; every other card has its page on the website.
    static let christmas = "christmas"
    /// The picture a card for a hard day begins with (the website's `QUIET_CARD`).
    static let quietDesign = "thank-you-23"

    /// The pencil's row, while it can be made.
    var ownWords: Kind? {
        kinds.first { $0.kind == Self.anyOccasion && $0.open }
    }

    /// A real card in every season: more than half of all cards sold are birthday cards.
    var birthday: Kind? {
        kinds.first { $0.kind == "birthday" && $0.open }
    }

    /// Where one's own picture goes on a card, while it can.
    var ownPicturePage: Kind? {
        ownPicture.flatMap { own in kinds.first { $0.kind == own.kind && $0.open } }
    }

    /// The ones that can be sent now. A day's cards come down when it's over (founder, 2026-12-23).
    var up: [Kind] {
        kinds.filter(\.open)
    }

    /// Too few for the stamps to need groups.
    var isFew: Bool {
        up.count < 20
    }
}
