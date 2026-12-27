//
//  HomeSearchDTOs.swift
//  Pantopus
//
//  A search of the whole home (`docs/product/deal-agent/11-household-search-contract.md`): "Just mine" or "Our home's", and the page of
//  somebody who joined one. That somebody at home has a search they didn't share is in no answer; who joined is only in its owner's.
//

import Foundation

/// Beside a buyer's sheet and on the owner's page. It isn't there at all for somebody who lives alone.
public struct DealHousehold: Decodable, Sendable, Hashable {
    public struct Option: Decodable, Sendable, Hashable, Identifiable {
        /// `me` or `home`.
        public let id: String
        public let title: String
        public let line: String
        public let offered: Bool
        public let why: String?
    }

    /// One at home that looks for the same thing already, and was shared.
    public struct Existing: Decodable, Sendable, Hashable, Identifiable {
        public struct Option: Decodable, Sendable, Hashable, Identifiable {
            /// `join` or `separate`.
            public let id: String
            public let title: String
            public let line: String
        }

        public struct Way: Decodable, Sendable, Hashable {
            public let label: String
            public let link: String
        }

        public let id: String
        public let joined: Bool
        public let title: String
        public let name: String
        public let line: String
        /// Empty for somebody who joined it.
        public let options: [Option]
        public let open: Way?
        public let note: String?
    }

    public let choice: String
    public let options: [Option]
    public let existing: Existing?
    /// "Sam joined.", for its owner alone.
    public let joinedLine: String?

    private enum CodingKeys: String, CodingKey {
        case choice, options, existing
        case joinedLine = "joined_line"
    }
}

/// `PUT /api/ai/deals/:id/home`.
public struct HomeShareBody: Encodable, Sendable {
    let shared: Bool
}

public struct HomeShareAnswer: Decodable, Sendable {
    public let household: DealHousehold?
}

/// A search of the home as somebody who joined it reads it: never a limit, an agreed price, an offer or a discussion.
public struct HomeSearch: Decodable, Sendable, Hashable, Identifiable {
    public struct Found: Decodable, Sendable, Hashable, Identifiable {
        public let ref: ItemRef
        public let audienceLine: String?
        public let title: String
        public let priceLine: String?
        public let condition: String?

        public var id: ItemRef {
            ref
        }

        private enum CodingKeys: String, CodingKey {
            case ref, title, condition
            case audienceLine = "audience_line"
            case priceLine = "price_line"
        }
    }

    public let id: String
    public let title: String
    /// `on`, `paused` or `over`, which says nothing but that.
    public let state: String
    public let statusLine: String?
    public let line: String?
    public let reserved: Bool?
    public let sharedLine: String?
    public let lookingFor: [DealRowDTO]
    /// Each with its own asking price, in the server's order.
    public let found: [Found]
    public let note: String?
    public let controls: [AITakenCareRowDTO.Control]

    private enum CodingKeys: String, CodingKey {
        case id, title, state, line, reserved, found, note, controls
        case statusLine = "status_line"
        case sharedLine = "shared_line"
        case lookingFor = "looking_for"
    }
}
