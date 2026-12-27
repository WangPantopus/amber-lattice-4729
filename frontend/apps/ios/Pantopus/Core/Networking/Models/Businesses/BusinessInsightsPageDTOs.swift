//
//  BusinessInsightsPageDTOs.swift
//  Pantopus
//
//  `page` of `GET /api/businesses/:id/insights`: the Insights page as the server wrote it for this reader, every card once,
//  words and numbers (docs/product/insights-2026-12-25/insights-page-build.md). The app draws it as it is and works nothing
//  out. A block or an action it doesn't know is passed over, so the server can add some later.
//

import Foundation

public struct BusinessInsightsPageDTO: Decodable, Sendable, Hashable {
    /// "Last 90 days. Trends compare with the 90 days before."
    public let intro: String?
    public let tiles: [Tile]
    /// In a phone's order.
    public let cards: [Card]
    /// "Money shows only to people the owner lets see it."
    public let foot: String?

    private enum CodingKeys: String, CodingKey { case intro, tiles, cards, foot }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        intro = container.lenient(String.self, forKey: .intro)
        tiles = container.lossyList(Tile.self, forKey: .tiles)
        cards = container.lossyList(Card.self, forKey: .cards)
        foot = container.lenient(String.self, forKey: .foot)
    }

    public struct Trend: Decodable, Sendable, Hashable {
        /// "Up 9%".
        public let text: String
        public let tone: String?
    }

    /// Where a tile, a button or a link goes. None of them sends anything.
    public enum Action: String, Sendable, Hashable, Decodable {
        case customers, money, statement, reviews, asks, item, offer, note, booking
        case shareMoment = "share_moment"
        case sharePage = "share_page"
    }

    public struct Tile: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let value: String
        public let sub: String?
        public let trend: Trend?
        public let opens: Action?

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey { case key, label, value, sub, trend, opens }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            key = try container.decode(String.self, forKey: .key)
            label = try container.decode(String.self, forKey: .label)
            value = try container.decode(String.self, forKey: .value)
            sub = container.lenient(String.self, forKey: .sub)
            trend = container.lenient(Trend.self, forKey: .trend)
            opens = container.lenient(Action.self, forKey: .opens)
        }
    }

    public struct Card: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let title: String
        /// Its column where there are two.
        public let isTrailing: Bool
        /// The server couldn't count this one in time: the card stays with a quiet line.
        public let unavailable: Bool
        public let blocks: [Block]

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey { case key, title, side, unavailable, blocks }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            key = try container.decode(String.self, forKey: .key)
            title = try container.decode(String.self, forKey: .title)
            isTrailing = container.lenient(String.self, forKey: .side) == "trailing"
            unavailable = container.lenient(Bool.self, forKey: .unavailable) ?? false
            blocks = container.lossyList(Block.self, forKey: .blocks)
        }
    }

    public struct Row: Decodable, Sendable, Hashable {
        public let label: String
        public let value: String
        public let sub: String?
        /// "Kept private": written quietly, never as a number.
        public let `private`: Bool?
        public let trend: Trend?
    }

    public struct Cell: Decodable, Sendable, Hashable {
        public let text: String
        public let `private`: Bool?
    }

    public struct Table: Decodable, Sendable, Hashable {
        public let columns: [String]
        public let rows: [Line]

        public struct Line: Decodable, Sendable, Hashable {
            public let label: String
            public let values: [Cell]
        }
    }

    public struct Chips: Decodable, Sendable, Hashable {
        public let title: String
        public let chips: [Chip]

        public struct Chip: Decodable, Sendable, Hashable {
            public let label: String
            public let value: String
        }
    }

    public struct Bars: Decodable, Sendable, Hashable {
        /// The number the axis ends at.
        public let top: String
        public let from: String
        public let to: String
        public let points: [Point]

        public struct Point: Decodable, Sendable, Hashable {
            public let label: String
            public let text: String
            public let fraction: Double
        }
    }

    /// Weekdays by parts of the day, from 0 (quiet) to 4 (busy); nil is closed.
    public struct Grid: Decodable, Sendable, Hashable {
        public let columns: [String]
        public let legend: [String]
        public let rows: [Line]

        public struct Line: Decodable, Sendable, Hashable {
            public let label: String
            public let levels: [Int?]
            /// The day in words, for VoiceOver.
            public let spoken: String
        }
    }

    public struct Quote: Decodable, Sendable, Hashable {
        public let title: String
        public let text: String
        public let sub: String?
    }

    public struct Way: Decodable, Sendable, Hashable {
        public let label: String
        public let action: Action
        public let itemId: String?

        private enum CodingKeys: String, CodingKey {
            case label, action
            case itemId = "item_id"
        }
    }

    public enum Block: Decodable, Sendable, Hashable {
        case rows([Row])
        case table(Table)
        case chips(Chips)
        case bars(Bars)
        case grid(Grid)
        case quote(Quote)
        case say(String)
        case note(String)
        case heading(String)
        case rule
        case button(Way)
        case link(Way)
        /// The app's own pieces: page views by day, and verified homes nearby.
        case views
        /// `canSend`: this person may send mail, not only look at Mail & Offers.
        case homes(canSend: Bool)

        private enum CodingKeys: String, CodingKey {
            case kind, rows, text
            case canSend = "can_send"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            let kind = try container.decode(String.self, forKey: .kind)
            if let words = try? container.decode(String.self, forKey: .text), let block = Self.words(kind, words) {
                self = block
                return
            }
            switch kind {
            case "rows": self = try .rows(container.decode([Row].self, forKey: .rows))
            case "table": self = try .table(Table(from: decoder))
            case "chips": self = try .chips(Chips(from: decoder))
            case "bars": self = try .bars(Bars(from: decoder))
            case "grid": self = try .grid(Grid(from: decoder))
            case "quote": self = try .quote(Quote(from: decoder))
            case "button": self = try .button(Way(from: decoder))
            case "link": self = try .link(Way(from: decoder))
            case "homes": self = .homes(canSend: (try? container.decode(Bool.self, forKey: .canSend)) ?? true)
            default:
                guard let own = Self.own[kind] else {
                    throw DecodingError.dataCorruptedError(forKey: .kind, in: container, debugDescription: "Unknown block \(kind)")
                }
                self = own
            }
        }

        /// A block that is one line of text.
        private static func words(_ kind: String, _ text: String) -> Self? {
            switch kind {
            case "say": .say(text)
            case "note": .note(text)
            case "heading": .heading(text)
            default: nil
            }
        }

        /// Blocks with nothing in them: a line across the card, and the app's own pieces.
        private static let own: [String: Self] = ["rule": .rule, "views": .views]
    }
}
