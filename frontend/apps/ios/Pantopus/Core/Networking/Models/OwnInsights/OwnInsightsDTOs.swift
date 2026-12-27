//
//  OwnInsightsDTOs.swift
//  Pantopus
//
//  A person's own insights as the server writes them (`backend/services/insights/page.js`): their money, and what
//  happened to a post, a Moment, a plan, a listing or a task of theirs. The app draws it and works nothing out; a card,
//  a row, an icon or a button it doesn't know is left out.
//

import Foundation

public struct InsightPageResponse: Decodable, Sendable, Hashable {
    public let page: InsightPageDTO
}

public struct InsightPageDTO: Decodable, Sendable, Hashable {
    public let title: String
    public let sub: String?
    public let tabs: [InsightTabDTO]?
    public let cards: [InsightCardDTO]
    public let footer: [InsightFootDTO]
}

/// A period, or "Tasks I posted" and "Tasks I did": each is a page of its own, by its `path`.
public struct InsightTabDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    public let selected: Bool
    public let path: String

    public var id: String {
        key
    }
}

public struct InsightFootDTO: Decodable, Sendable, Hashable {
    public let icon: String
    public let text: String
}

public struct InsightCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Total: Decodable, Sendable, Hashable {
        public let text: String
        public let tone: String
    }

    public struct Tile: Decodable, Sendable, Hashable {
        public let label: String
        public let value: String
    }

    public let key: String
    public let column: String
    public let icon: String?
    public let kicker: String?
    public let total: Total?
    public let title: String?
    public let size: String?
    public let body: String?
    public let tiles: [Tile]
    public let rows: [InsightRowDTO]
    public let choices: [InsightActionDTO]
    public let note: String?
    public let actions: [InsightActionDTO]

    public var id: String {
        key
    }
}

/// `line` (a label and its value), `item` (opens another page) or `rule`.
public struct InsightRowDTO: Decodable, Sendable, Hashable {
    public let kind: String
    public let label: String?
    public let sub: String?
    public let value: String?
    public let action: InsightActionDTO?
}

public struct InsightActionDTO: Decodable, Sendable, Hashable {
    public let kind: String
    public let label: String
    public let id: String?
    /// `insights`: another of these pages.
    public let path: String?
    /// `came`: how many people came.
    public let count: Int?
    /// `see_offers`: on a `listing` or a `task`.
    public let about: String?
    /// `find_tasks`: only this kind.
    public let category: String?

    public init(
        kind: String,
        label: String,
        id: String? = nil,
        path: String? = nil,
        count: Int? = nil,
        about: String? = nil,
        category: String? = nil
    ) {
        self.kind = kind
        self.label = label
        self.id = id
        self.path = path
        self.count = count
        self.about = about
        self.category = category
    }
}
