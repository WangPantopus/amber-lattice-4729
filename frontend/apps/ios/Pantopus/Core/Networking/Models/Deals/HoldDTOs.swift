//
//  HoldDTOs.swift
//  Pantopus
//
//  "Reserve one match for me", and one automatic hold on one card (`docs/product/deal-agent/09-commitment-contract.md`, section 10,
//  behind `deal_auto_hold`). Every sentence is the server's, and nothing here is chosen for anybody: what the person allows goes back
//  with the words they read.
//

import Foundation

/// `permission` on a buyer's search: what they allowed, or that nothing is allowed yet. Missing where this isn't for them.
public struct HoldPermission: Decodable, Sendable, Hashable {
    public struct TakeBack: Decodable, Sendable, Hashable {
        public struct Question: Decodable, Sendable, Hashable {
            public let title: String
            public let body: String
            public let yes: String
            public let no: String
        }

        public let label: String
        public let confirm: Question
    }

    /// `none`, `reserve` (it may agree on one, and asks before any hold) or `hold`.
    public let state: String
    public let title: String
    public let line: String?
    /// Nil while nothing is allowed.
    public let takeBack: TakeBack?
    /// The words they allowed, where the server sends them along.
    public let text: String?

    private enum CodingKeys: String, CodingKey {
        case state, title, line, text
        case takeBack = "take_back"
    }
}

/// `GET /api/ai/deals/:id/hold-permission`: both sheets, 07A and 07B.
public struct HoldPermissionSheet: Decodable, Sendable, Hashable {
    public struct Words: Decodable, Sendable, Hashable {
        /// Nil for a line that stands by itself.
        public let title: String?
        public let line: String
    }

    /// Why this search can't have one.
    public struct Blocked: Decodable, Sendable, Hashable {
        public let code: String
        public let line: String
    }

    /// "Reserve one match for me".
    public struct Reserve: Decodable, Sendable, Hashable {
        public let title: String
        public let rows: [DealRowDTO]
        public let option: Words
        public let note: Words
        public let footer: String
        public let next: String
        public let ask: String
    }

    public struct Card: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        /// "Visa ending in 4242".
        public let label: String
        public let can: Bool
        /// Why it can't be used for this.
        public let why: String?
        /// From when something can be reserved with it.
        public let line: String?
    }

    public struct Amount: Decodable, Sendable, Hashable {
        public let cents: Int
        /// They can choose less, never more.
        public let mostCents: Int?
        public let text: String
        /// Of the month: that less is left than one purchase may cost, by the amounts the sheet opens with.
        public let line: String?

        private enum CodingKeys: String, CodingKey {
            case cents, text, line
            case mostCents = "most_cents"
        }
    }

    public struct Hours: Decodable, Sendable, Hashable {
        public let week: HoldHours.Day
        public let weekend: HoldHours.Day
        public let widest: HoldHours.Day
        public let title: String
        public let anyHour: Words
        public let waits: Words
        public let line: String

        private enum CodingKeys: String, CodingKey {
            case week, weekend, widest, title, waits, line
            case anyHour = "any_hour"
        }
    }

    /// "Allow one automatic hold".
    public struct Hold: Decodable, Sendable, Hashable {
        public let title: String
        public let cards: [Card]
        /// No hold can be allowed now: after two late cancellations Pantopus rests. Reserving one without a hold stays possible.
        public let blocked: Blocked?
        public let noCard: String?
        public let perPurchase: Amount
        public let month: Amount
        public let used: Amount
        public let hours: Hours
        public let option: Words
        public let notes: [Words]
        public let textVersion: Int
        public let allow: String
        public let ask: String

        private enum CodingKeys: String, CodingKey {
            case title, cards, blocked, month, used, hours, option, notes, allow, ask
            case noCard = "no_card"
            case perPurchase = "per_purchase"
            case textVersion = "text_version"
        }
    }

    public let revision: Int
    public let blocked: Blocked?
    /// What stands already.
    public let given: HoldPermission?
    public let reserve: Reserve
    public let hold: Hold
}

/// When Pantopus may hold the card, by the clock at the buyer's home: "09:00" to "19:00".
public struct HoldHours: Codable, Sendable, Hashable {
    public struct Day: Codable, Sendable, Hashable {
        public var from: String
        public var to: String

        private enum CodingKeys: String, CodingKey {
            case from, to
        }
    }

    public var week: Day
    public var weekend: Day
}

/// What they chose: sent to read the words, and once more with their yes.
public struct HoldPermissionBody: Encodable, Sendable, Hashable {
    public struct Hold: Encodable, Sendable, Hashable {
        public let cardId: String
        public let perPurchaseCents: Int
        public let monthCents: Int
        public let textVersion: Int
        public let hours: HoldHours

        private enum CodingKeys: String, CodingKey {
            case hours
            case cardId = "card_id"
            case perPurchaseCents = "per_purchase_cents"
            case monthCents = "month_cents"
            case textVersion = "text_version"
        }
    }

    public let revision: Int
    /// Nil: "Ask me before any hold".
    public let hold: Hold?
    /// Which words they read.
    public var textKey: String?
    /// `face` or `fingerprint`; nil after they signed in again.
    public var verifiedBy: String?

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(revision, forKey: .revision)
        try container.encode(true, forKey: .reserve)
        // Said also when it is nil: that is an answer of its own.
        try container.encode(hold, forKey: .hold)
        try container.encodeIfPresent(textKey, forKey: .textKey)
        try container.encodeIfPresent(verifiedBy, forKey: .verifiedBy)
    }

    private enum CodingKeys: String, CodingKey {
        case revision, reserve, hold
        case textKey = "text_key"
        case verifiedBy = "verified_by"
    }
}

/// `POST …/hold-permission/preview`: the very words, to be read before they prove that it is them.
public struct HoldPermissionWords: Decodable, Sendable, Hashable {
    public let text: String
    public let textKey: String
    public let button: String
    /// That less is left of the month they chose than one purchase may cost.
    public let line: String?

    private enum CodingKeys: String, CodingKey {
        case text, button, line
        case textKey = "text_key"
    }
}

/// What stands after a yes, and after it was taken back.
public struct HoldPermissionResponse: Decodable, Sendable {
    public let permission: HoldPermission?
}

/// `GET /api/ai/hold-receipts/:offerId`: what they allowed, in the words they saw, and what happened. The buyer's alone.
public struct HoldReceipt: Decodable, Sendable, Hashable {
    public struct Month: Decodable, Sendable, Hashable {
        /// "$410 of $500".
        public let text: String
        public let line: String
    }

    public struct Allowed: Decodable, Sendable, Hashable {
        public let text: String
        public let given: String
        public let verified: String?
        public let card: String?
    }

    public struct Confirmed: Decodable, Sendable, Hashable {
        public let label: String
    }

    public struct Step: Decodable, Sendable, Hashable {
        public let when: String
        public let text: String
    }

    public let title: String?
    public let price: String
    /// "$215 + $15".
    public let parts: String?
    public let freeUntil: String?
    public let cardUntil: String?
    /// Nil when nothing is held or was charged for it.
    public let month: Month?
    public let allowed: Allowed
    public let confirmed: [Confirmed]
    public let happened: [Step]

    private enum CodingKeys: String, CodingKey {
        case title, price, parts, month, allowed, confirmed, happened
        case freeUntil = "free_until"
        case cardUntil = "card_until"
    }
}

/// The way to it, on the buyer's own offer.
public struct HoldReceiptLink: Decodable, Sendable, Hashable {
    /// "See permission and receipt".
    public let label: String
    /// "This month, with this one": "$410 of $500".
    public let month: HoldReceipt.Month?
}
