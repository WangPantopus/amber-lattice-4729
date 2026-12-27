//
//  ItemInboxDTOs.swift
//  Pantopus
//
//  A seller's offers on one item, in the server's order (`docs/product/deal-agent/07-items-contract.md`, section 8). The order, the
//  reasons, the minimum and what they are left with are the seller's alone: never logged, counted, kept or sent anywhere.
//

import Foundation

/// `GET /api/listings/:id/inbox`, for its seller.
public struct ItemInbox: Decodable, Sendable, Hashable {
    /// The one Pantopus would accept, by the seller's own instructions.
    public struct Recommendation: Decodable, Sendable, Hashable {
        public let offerId: String
        /// "Why I'd accept".
        public let title: String
        public let line: String?

        private enum CodingKeys: String, CodingKey {
            case title, line
            case offerId = "offer_id"
        }
    }

    /// The instructions this item has.
    public struct Instructions: Decodable, Sendable, Hashable {
        public let id: String
        /// `on`, `paused` or `over`.
        public let state: String
        public let revision: Int?
    }

    /// What others asked and paid around here.
    public struct Evidence: Decodable, Sendable, Hashable {
        public let line: String?
    }

    public struct Empty: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    public let listingId: String
    public let title: String
    public let status: String?
    /// "Three offers", "Two offers, one you answered".
    public let countLine: String?
    /// "You ask $450".
    public let askingLine: String?
    public let offers: [ItemInboxOffer]
    /// Discussions with people who have no offer.
    public let talks: [ItemTalkItem]
    public let recommendation: Recommendation?
    /// "Nothing reaches your $350 minimum after fees yet."
    public let noPick: String?
    public let deal: Instructions?
    public let evidence: Evidence?
    public let empty: Empty?

    private enum CodingKeys: String, CodingKey {
        case title, status, offers, talks, recommendation, deal, evidence, empty
        case listingId = "listing_id"
        case countLine = "count_line"
        case askingLine = "asking_line"
        case noPick = "no_pick"
    }
}

/// One offer with everything it says, for the seller.
public struct ItemInboxOffer: Decodable, Sendable, Hashable, Identifiable {
    public struct Buyer: Decodable, Sendable, Hashable {
        public let id: String?
        public let displayName: String?
        public let handle: String?
        public let avatarUrl: String?
    }

    /// "Suggest a change": where an offer for discussion can take the place of another price.
    public struct Propose: Decodable, Sendable, Hashable {
        public let label: String
        public let form: ItemTalkForm?
    }

    public let id: String
    public let status: String
    /// The thing itself is on it, too.
    public let card: ItemCard?
    public let buyer: Buyer?
    public let message: String?
    /// What the seller asked for instead, all in.
    public let counterCents: Int?
    public let updatedAt: String?
    public let expiresAt: String?
    /// `pantopus` where their own instruction said yes; else `you`.
    public let acceptedBy: String?
    /// "It's held for them until Wed, Jan 6."
    public let heldLine: String?
    /// "Under your $350 minimum after fees.", "Later than you want it gone."
    public let noteLine: String?
    /// "The $390 alternative is for Monday. You want the sofa gone by Friday."
    public let why: String?
    public let talk: ItemTalkItem?
    public let propose: Propose?
    /// `public` or `private`, in the list of everything they sell.
    public let audience: String?
    /// "A verified neighbor · about 2 mi": no name before a pickup is booked.
    public let whoLine: String?
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?
    /// Its title, rows, money and buttons.
    public let view: ItemOfferView

    private enum CodingKeys: String, CodingKey {
        case id, status, card, buyer, message, why, talk, propose, badge, audience
        case whoLine = "who_line"
        case counterCents = "counter_cents"
        case updatedAt = "updated_at"
        case expiresAt = "expires_at"
        case acceptedBy = "accepted_by"
        case heldLine = "held_line"
        case noteLine = "note_line"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        id = try box.decode(String.self, forKey: .id)
        status = try box.decode(String.self, forKey: .status)
        card = try box.decodeIfPresent(ItemCard.self, forKey: .card)
        buyer = try box.decodeIfPresent(Buyer.self, forKey: .buyer)
        message = try box.decodeIfPresent(String.self, forKey: .message)
        counterCents = try box.decodeIfPresent(Int.self, forKey: .counterCents)
        updatedAt = try box.decodeIfPresent(String.self, forKey: .updatedAt)
        expiresAt = try box.decodeIfPresent(String.self, forKey: .expiresAt)
        acceptedBy = try box.decodeIfPresent(String.self, forKey: .acceptedBy)
        heldLine = try box.decodeIfPresent(String.self, forKey: .heldLine)
        noteLine = try box.decodeIfPresent(String.self, forKey: .noteLine)
        why = try box.decodeIfPresent(String.self, forKey: .why)
        talk = try box.decodeIfPresent(ItemTalkItem.self, forKey: .talk)
        propose = try box.decodeIfPresent(Propose.self, forKey: .propose)
        audience = try box.decodeIfPresent(String.self, forKey: .audience)
        whoLine = try box.decodeIfPresent(String.self, forKey: .whoLine)
        badge = try box.decodeIfPresent(DealBadge.self, forKey: .badge)
        view = try ItemOfferView(from: decoder)
    }

    public var name: String {
        buyer?.displayName ?? "Someone"
    }

    /// "Sam", inside a sentence.
    public var firstName: String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    /// Waiting for an answer from one of the two.
    public var isLive: Bool {
        ["pending", "countered"].contains(status)
    }

    /// It has the item, or bought it.
    public var hasIt: Bool {
        ["accepted", "completed"].contains(status)
    }
}

/// A discussion about an item in a list: with whom, the newest offer, whose turn.
public struct ItemTalkItem: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let listingId: String?
    public let with: GigTalkPerson
    public let state: String
    /// `you`, `them` or nil.
    public let waitingOn: String?
    /// "$370 on the table".
    public let line: String
    /// "Your answer. Open until Wed at 4 PM."
    public let statusLine: String
    /// Where it stands, in the server's one word.
    public let badge: DealBadge?

    public var isLive: Bool {
        GigTalkState.isLive(state)
    }

    private enum CodingKeys: String, CodingKey {
        case id, with, state, line, badge
        case listingId = "listing_id"
        case waitingOn = "waiting_on"
        case statusLine = "status_line"
    }
}

/// The terms an offer for discussion on an item starts from, and what can be chosen.
public struct ItemTalkForm: Decodable, Sendable, Hashable {
    public let choices: ItemChoices
    public let terms: ItemTerms

    private enum CodingKeys: String, CodingKey {
        case terms
    }

    public init(from decoder: any Decoder) throws {
        terms = try decoder.container(keyedBy: CodingKeys.self).decode(ItemTerms.self, forKey: .terms)
        choices = try ItemChoices(from: decoder)
    }
}
