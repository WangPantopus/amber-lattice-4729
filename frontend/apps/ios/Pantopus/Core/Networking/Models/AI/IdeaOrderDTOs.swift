//
//  IdeaOrderDTOs.swift
//  Pantopus
//
//  One order to look at (`docs/product/autopilot-v2/14-ordering-contract.md`, section 4): a thing a shop nearby sells right
//  now, priced for this person. Nothing here orders anything: its button opens the shop's own checkout with the bag filled.
//

import Foundation

/// What an order was asked for with ("soup", "no shellfish"), as the server used it. Sent back unchanged for the next one.
public struct IdeaOrderAskDTO: Codable, Sendable, Hashable {
    public let words: String?
    public let by: String?
    public let mostCents: Int?
    public let avoid: [String]?

    private enum CodingKeys: String, CodingKey {
        case words, by, avoid
        case mostCents = "most_cents"
    }

    /// Beside the other keys of the request; what wasn't said isn't sent.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(words, forKey: .words)
        try container.encodeIfPresent(by, forKey: .by)
        try container.encodeIfPresent(mostCents, forKey: .mostCents)
        try container.encodeIfPresent(avoid, forKey: .avoid)
    }
}

/// The suggestion's own part: every amount and sentence is the server's.
public struct IdeaOrderDTO: Decodable, Sendable, Hashable {
    public struct Business: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
        public let username: String?
    }

    /// The shop's place it is for. A shop at somebody's home keeps its address to itself: then there is none here.
    public struct Location: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String?
        public let address: String?
    }

    public struct Item: Decodable, Sendable, Hashable {
        public let name: String
        public let quantity: Int
    }

    public let business: Business
    public let location: Location?
    public let items: [Item]
    public let totalText: String
    public let totalNote: String?
    public let readyLine: String?
    public let byLine: String?
    public let payLine: String?
    public let answerLine: String?
    public let cancelLine: String?
    public let careLine: String?
    public let nothingLine: String?

    private enum CodingKeys: String, CodingKey {
        case business, location, items
        case totalText = "total_text"
        case totalNote = "total_note"
        case readyLine = "ready_line"
        case byLine = "by_line"
        case payLine = "pay_line"
        case answerLine = "answer_line"
        case cancelLine = "cancel_line"
        case careLine = "care_line"
        case nothingLine = "nothing_line"
    }
}
