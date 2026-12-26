//
//  DealRecapDTOs.swift
//  Pantopus
//
//  A private look back at a week or a month (`docs/product/deal-agent/19-short-sheet-contract.md`, section 4): only what was completed,
//  for this person alone. It is worked out each time, and nothing of it is kept, shared or logged.
//

import Foundation

public struct DealRecapAnswer: Decodable, Sendable, Hashable {
    public struct Recap: Decodable, Sendable, Hashable {
        public struct Fact: Decodable, Sendable, Hashable, Identifiable {
            public let key: String
            public let text: String

            public var id: String {
                key
            }
        }

        public struct Happened: Decodable, Sendable, Hashable {
            public let at: String?
            public let badge: DealBadge?
            /// "Standing desk · $230".
            public let title: String
            /// "Asked $275 with delivery, agreed on $230", where both are on record.
            public let line: String?
            public let link: String?
        }

        public let title: String
        /// "Only you see this."
        public let note: String?
        public let facts: [Fact]
        public let happened: [Happened]
    }

    /// Nil: nothing was completed. Then nothing is said, also not that.
    public let recap: Recap?
}

/// "Your December", in the month after.
public struct DealRecapRow: Decodable, Sendable, Hashable {
    public let title: String
    public let link: String
}

/// Which one, as its link names it.
public struct DealRecapPeriod: Hashable, Sendable {
    /// `week` or `month`.
    public var period = "month"
    /// Any day in it: "2026-12-01". Nil is now.
    public var day: String?
}
