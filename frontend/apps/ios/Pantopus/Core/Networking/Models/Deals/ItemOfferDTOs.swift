//
//  ItemOfferDTOs.swift
//  Pantopus
//
//  An offer on an item with its price, day, hour and loading (`docs/product/deal-agent/07-items-contract.md`, section 5). The
//  delivery's price is the seller's and the total is the server's: neither is worked out here. `money` and `why` are the seller's
//  own: they are never logged, counted or sent anywhere else.
//

import Foundation

/// What an offer says. Every field is named, and the server refuses any other.
public struct ItemTerms: Codable, Sendable, Hashable {
    public var factsVersion: Int
    /// The item alone; 0 for something free.
    public var itemCents: Int
    /// `pickup` or `delivery`.
    public var handoff: String
    public var startsAt: String?
    public var endsAt: String?
    /// `buyer`, `seller` or nil for left open.
    public var loading: String?
    /// Nil is as long as it can be.
    public var expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case handoff, loading
        case factsVersion = "facts_version"
        case itemCents = "item_cents"
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case expiresAt = "expires_at"
    }
}

/// How an item can change hands for this reader, with the seller's next hours, and who can load it.
public struct ItemChoices: Decodable, Sendable, Hashable {
    public struct Hours: Decodable, Sendable, Hashable, Identifiable {
        public let startsAt: String
        public let endsAt: String
        /// "Today · 4–6 PM".
        public let label: String

        public var id: String {
            startsAt
        }

        private enum CodingKeys: String, CodingKey {
            case label
            case startsAt = "starts_at"
            case endsAt = "ends_at"
        }
    }

    public struct Way: Decodable, Sendable, Hashable, Identifiable {
        public let handoff: String
        /// "Delivery · $15".
        public let label: String
        public let priceCents: Int
        public let hours: [Hours]
        public let enabled: Bool
        /// Why it can't be chosen.
        public let why: String?

        public var id: String {
            handoff
        }

        private enum CodingKeys: String, CodingKey {
            case handoff, label, hours, enabled, why
            case priceCents = "price_cents"
        }
    }

    public struct Loading: Decodable, Sendable, Hashable {
        public struct Choice: Decodable, Sendable, Hashable {
            public let value: String?
            /// "I load it".
            public let label: String
        }

        public let choices: [Choice]
        public let suggested: String?
    }

    public let ways: [Way]
    public let loading: Loading?
    public let timeZone: String?

    private enum CodingKeys: String, CodingKey {
        case ways, loading
        case timeZone = "time_zone"
    }
}

/// `GET /api/listings/:id/offer-form`.
public struct ItemOfferForm: Decodable, Sendable, Hashable {
    public let title: String?
    public let factsVersion: Int
    public let free: Bool
    /// "They ask $450."
    public let askingLine: String?
    public let choices: ItemChoices
    public let terms: ItemTerms
    /// How long an offer may stay open.
    public let expires: Expires?

    public struct Expires: Decodable, Sendable, Hashable {
        public let mostHours: Double
        /// "An offer is open for two days at most."
        public let line: String

        private enum CodingKeys: String, CodingKey {
            case line
            case mostHours = "most_hours"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case title, free, terms, expires
        case factsVersion = "facts_version"
        case askingLine = "asking_line"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        title = try box.decodeIfPresent(String.self, forKey: .title)
        factsVersion = try box.decode(Int.self, forKey: .factsVersion)
        free = try box.decodeIfPresent(Bool.self, forKey: .free) ?? false
        askingLine = try box.decodeIfPresent(String.self, forKey: .askingLine)
        terms = try box.decode(ItemTerms.self, forKey: .terms)
        expires = try box.decodeIfPresent(Expires.self, forKey: .expires)
        choices = try ItemChoices(from: decoder)
    }
}

/// `POST /api/listings/:id/offer-preview`: what is about to be sent (05A). Nothing is stored.
public struct ItemOfferReview: Decodable, Sendable, Hashable {
    public struct Warning: Decodable, Sendable, Hashable {
        /// "You'll need help loading."
        public let title: String
        public let line: String?
    }

    /// "$365 with pickup today".
    public let title: String
    public let totalCents: Int
    public let rows: [DealRowDTO]
    public let warnings: [Warning]?
    public let note: String?
    /// "Send $365 offer".
    public let button: String

    private enum CodingKeys: String, CodingKey {
        case title, rows, warnings, note, button
        case totalCents = "total_cents"
    }
}

public struct ItemTermsBody: Encodable, Sendable {
    let terms: ItemTerms
}

/// `POST /api/listings/:id/offers` with its terms.
public struct ItemOfferBody: Encodable, Sendable {
    let terms: ItemTerms
    let message: String?
}

/// Something about the listing that isn't as it was.
public struct ItemChange: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    /// "The legs stay on", "Now: Pickup · Sat · 10–11 AM".
    public let line: String

    public var id: String {
        key
    }
}

/// What comes with `409 LISTING_CHANGED`.
public struct ItemListingChanged: Decodable, Sendable, Hashable {
    public let error: String?
    public let factsVersion: Int?
    public let changes: [ItemChange]?

    private enum CodingKeys: String, CodingKey {
        case error, changes
        case factsVersion = "facts_version"
    }

    /// Nil for any other refusal.
    static func from(_ error: any Error) -> ItemListingChanged? {
        guard case let APIError.clientError(_, body) = error, APIError.code(in: body) == "LISTING_CHANGED" else { return nil }
        return body?.data(using: .utf8).flatMap { try? JSONDecoder().decode(ItemListingChanged.self, from: $0) }
            ?? ItemListingChanged(error: nil, factsVersion: nil, changes: nil)
    }

    private init(error: String?, factsVersion: Int?, changes: [ItemChange]?) {
        self.error = error
        self.factsVersion = factsVersion
        self.changes = changes
    }
}

/// An offer as one of its two people reads it. Absent while `deal_items` is off.
public struct ItemOfferView: Decodable, Sendable, Hashable {
    public struct Outdated: Decodable, Sendable, Hashable {
        public let line: String
        public let changes: [ItemChange]
        public let factsVersion: Int

        private enum CodingKeys: String, CodingKey {
            case line, changes
            case factsVersion = "facts_version"
        }
    }

    public struct Control: Decodable, Sendable, Hashable {
        public let kind: String
        public let label: String
        public let style: String?
        public let enabled: Bool
        public let why: String?
        /// In the list of everything they sell: where this answer goes.
        public let send: OfferSend?
    }

    /// What the seller is left with. Theirs alone.
    public struct Money: Decodable, Sendable, Hashable {
        public let rows: [DealRowDTO]
        public let youReceiveCents: Int?

        private enum CodingKeys: String, CodingKey {
            case rows
            case youReceiveCents = "you_receive_cents"
        }
    }

    /// Where the buyer's payment stands, for the seller of an accepted one.
    public struct Payment: Decodable, Sendable, Hashable {
        public let state: String
        public let confirmed: Bool?
        public let line: String
    }

    /// "$365 with pickup today"; for the seller "$365 · Collected today".
    public let title: String
    public let totalCents: Int
    /// Nil for one that only names a price, from an older app.
    public let terms: ItemTermsSaid?
    /// Goes back with a yes, so that it counts for this offer alone.
    public let termsKey: String?
    public let rows: [DealRowDTO]
    public let outdated: Outdated?
    public let controls: [Control]
    /// "Buyer handles all loading".
    public let lead: String?
    /// "Pickup today from 4 to 5 PM. No delivery needed."
    public let line: String?
    public let money: Money?
    public let note: String?
    public let payment: Payment?

    private enum CodingKeys: String, CodingKey {
        case title, terms, rows, outdated, controls, lead, line, money, note, payment
        case totalCents = "total_cents"
        case termsKey = "terms_key"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        title = try box.decode(String.self, forKey: .title)
        totalCents = try box.decodeIfPresent(Int.self, forKey: .totalCents) ?? 0
        terms = try box.decodeIfPresent(ItemTermsSaid.self, forKey: .terms)
        termsKey = try box.decodeIfPresent(String.self, forKey: .termsKey)
        rows = try box.decodeIfPresent([DealRowDTO].self, forKey: .rows) ?? []
        outdated = try box.decodeIfPresent(Outdated.self, forKey: .outdated)
        controls = try box.decodeIfPresent([Control].self, forKey: .controls) ?? []
        lead = try box.decodeIfPresent(String.self, forKey: .lead)
        line = try box.decodeIfPresent(String.self, forKey: .line)
        // The server says `false` where there is nothing to pay.
        money = try? box.decodeIfPresent(Money.self, forKey: .money)
        note = try box.decodeIfPresent(String.self, forKey: .note)
        payment = try box.decodeIfPresent(Payment.self, forKey: .payment)
    }

    func control(_ kind: String) -> Control? {
        controls.first { $0.kind == kind }
    }
}

/// An offer's terms as the server keeps them.
public struct ItemTermsSaid: Decodable, Sendable, Hashable {
    public struct Window: Decodable, Sendable, Hashable {
        public let start: String
        public let end: String
        /// Where the item is.
        public let zone: String?
    }

    public let window: Window?
    public let totalCents: Int
    public let itemCents: Int
    public let deliveryCents: Int?
    public let handoff: String?

    private enum CodingKeys: String, CodingKey {
        case handoff, window
        case totalCents = "total_cents"
        case itemCents = "item_cents"
        case deliveryCents = "delivery_cents"
    }
}

/// While the buyer's card is held: the question only its owner can answer, and what goes back with their yes (section 5.1).
public struct ListingConfirm: Decodable, Sendable, Hashable {
    public let totalCents: Int
    public let termsKey: String
    /// "Do you have it?"
    public let title: String
    public let body: String
    /// "I have it. Pay $230".
    public let yes: String
    public let no: String?
    /// What they look at first, each ticked. The ticks aren't sent.
    public let checks: [HandoverCheck]?
    /// From the handover time on. Nil: at once.
    public let enabled: Bool?
    public let opensAt: String?

    private enum CodingKeys: String, CodingKey {
        case title, body, yes, no, checks, enabled
        case totalCents = "total_cents"
        case termsKey = "terms_key"
        case opensAt = "opens_at"
    }
}

/// `POST …/offers/:id/complete`. Without a card there is nothing to name.
public struct CompleteListingOfferBody: Encodable, Sendable {
    var totalCents: Int?
    var termsKey: String?
    /// The seller was paid another way: the hold is let go, and nobody is charged.
    var paidAnotherWay: Bool?

    private enum CodingKeys: String, CodingKey {
        case totalCents = "total_cents"
        case termsKey = "terms_key"
        case paidAnotherWay = "paid_another_way"
    }
}

/// `POST …/offers/:id/review`: keeps an offer as it is after a correction, or leaves one that was accepted.
public struct ReviewListingOfferBody: Encodable, Sendable {
    let factsVersion: Int
    let keep: Bool

    private enum CodingKeys: String, CodingKey {
        case keep
        case factsVersion = "facts_version"
    }
}

/// The offer a yes is about; left out where the server gave none.
public struct AcceptListingOfferBody: Encodable, Sendable {
    let termsKey: String?
    let overLimit: Bool?

    private enum CodingKeys: String, CodingKey {
        case termsKey = "terms_key"
        case overLimit = "over_limit"
    }
}
