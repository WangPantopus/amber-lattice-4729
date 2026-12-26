//
//  AudienceDTOs.swift
//  Pantopus
//
//  "Who can see it" (`docs/product/deal-agent/08-private-matches-contract.md`, section 7): a public listing or a private match, chosen
//  before it goes up. Every sentence is the server's. What the form sends for a look isn't stored there, and never written down here.
//

import Foundation

public struct AudienceChoices: Decodable, Sendable, Hashable {
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        /// `public` or `private`.
        public let value: String
        public let label: String
        public let line: String
        public let offered: Bool
        /// Why it can't be had.
        public let why: String?
        public let blocked: AudienceBlocked?

        public var id: String {
            value
        }
    }

    public let title: String
    public let note: String?
    public let audiences: [Choice]
}

/// Under "Private match" where it was chosen and can't be had: it stays chosen, and nothing goes up.
public struct AudienceBlocked: Decodable, Sendable, Hashable {
    public struct Way: Decodable, Sendable, Hashable, Identifiable {
        /// `category`, `home`, `payouts` or `public`.
        public let kind: String
        public let label: String

        public var id: String {
            kind
        }
    }

    public let title: String
    public let line: String
    public let note: String?
    public let buttons: [Way]
}

/// `POST /api/listings/private/preview`: the whole form.
public struct PrivateFormBody: Encodable, Sendable, Hashable {
    var title = ""
    var description = ""
    var category: String
    var condition: String?
    var free = false
    var priceCents: Int?
    /// The least they want to be left with. Theirs alone.
    var minNetCents: Int?
    var photoFileIds: [String] = []
    var item: PrivateFactsBody?
    var pickupWindows: [ItemHours] = []
    var allowRunner = false
    /// `porch_pickup` or `person_present`.
    var accessKind: String?

    private enum CodingKeys: String, CodingKey {
        case title, description, category, condition, free, item
        case priceCents = "price_cents"
        case minNetCents = "min_net_cents"
        case photoFileIds = "photo_file_ids"
        case pickupWindows = "pickup_windows"
        case allowRunner = "allow_runner"
        case accessKind = "access_kind"
    }
}

public struct PrivateFormReview: Decodable, Sendable, Hashable {
    public struct Problem: Decodable, Sendable, Hashable {
        /// The part of the form it is about.
        public let field: String?
        public let line: String
        /// `home` or `payouts`: what has to be done elsewhere first.
        public let needs: String?
    }

    /// What is left of each amount after the card fee.
    public struct Sums: Decodable, Sendable, Hashable {
        public let ask: SellerSum?
        /// "At least $372, so that you receive $350."
        public let least: SellerSum?
    }

    public struct Fact: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let text: String

        public var id: String {
            key
        }
    }

    public let audienceLine: String
    public let title: String
    public let problems: [Problem]
    public let rows: [DealRowDTO]
    public let sums: Sums?
    public let facts: [Fact]
    public let othersSee: String
    public let runnerNote: String?
    public let button: String
    /// What the button does, in order; none while something isn't right.
    public let steps: [OfferSend]

    private enum CodingKeys: String, CodingKey {
        case title, problems, rows, sums, facts, button, steps
        case audienceLine = "audience_line"
        case othersSee = "others_see"
        case runnerNote = "runner_note"
    }
}

/// What a step answers: the thing it made.
struct PrivateStepAnswer: Decodable {
    struct Thing: Decodable {
        let id: String
        let status: String?
    }

    let dispatch: Thing?
}
