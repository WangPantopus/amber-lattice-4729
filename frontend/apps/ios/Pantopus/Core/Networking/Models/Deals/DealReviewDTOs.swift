//
//  DealReviewDTOs.swift
//  Pantopus
//
//  What the server decides once for every app (`docs/product/deal-agent/17-founder-review.md`): where a deal stands, in one word and
//  one color; what Pantopus really did for it, from what is on record; and where a value on the short sheet could come from. No app
//  makes up a status, counts anything or works out a first offer.
//

import Foundation

/// A label and its value, as the server writes both.
public struct DealRowDTO: Decodable, Sendable, Hashable {
    public let label: String
    public let value: String
    public let strong: Bool?
    /// Right under the value: "You receive $344.25 after the card fee".
    public let note: String?

    public init(label: String, value: String, strong: Bool? = nil, note: String? = nil) {
        self.label = label
        self.value = value
        self.strong = strong
        self.note = note
    }
}

/// "Card held · $230". It is never kept: the page is read again after every action.
public struct DealBadge: Decodable, Sendable, Hashable {
    public let key: String
    public let label: String
    /// `gray`, `blue`, `amber` or `green`.
    public let tone: String?
    /// "Your $230 was given back."
    public let line: String?
}

/// "Finding your standing desk": what is on record, at most four facts, as sentences. Nil where there is nothing to say.
public struct DealProgress: Decodable, Sendable, Hashable {
    public struct Fact: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let text: String

        public var id: String {
            key
        }
    }

    public let headline: String
    public let facts: [Fact]
    /// When it was looked at last.
    public let asOf: String?

    private enum CodingKeys: String, CodingKey {
        case headline, facts
        case asOf = "as_of"
    }

    /// "12 listings checked · 3 matches".
    public var line: String {
        facts.map(\.text).joined(separator: " · ")
    }
}

/// Where a value could come from that the person hasn't typed. It is no term before they send it.
public struct DealSuggestion: Decodable, Sendable, Hashable {
    /// The amount, where it is one.
    public let cents: Int?
    /// `said`, `preference` or `typical`.
    public let from: String
    /// "Typical here".
    public let label: String
    public let line: String?

    private enum CodingKeys: String, CodingKey {
        case value, from, label, line
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        cents = try? box.decodeIfPresent(Int.self, forKey: .value)
        from = try box.decode(String.self, forKey: .from)
        label = try box.decode(String.self, forKey: .label)
        line = try box.decodeIfPresent(String.self, forKey: .line)
    }
}
