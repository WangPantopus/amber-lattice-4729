//
//  ListingOfferDTOs.swift
//  Pantopus
//
//  Decoder shapes for `/api/listings/:listingId/offers` and its child
//  mutation routes. The marketplace's structured listing-offer system
//  is distinct from the gig-bid plumbing in `OffersDTOs.swift` —
//  different table (`ListingOffer`), different fields (`amount` vs
//  `bid_amount`), different status lifecycle.
//

import Foundation

/// Envelope from `GET /api/listings/:listingId/offers`. Route
/// `backend/routes/listingOffers.js:78`.
public struct ListingOffersResponse: Decodable, Sendable {
    public let offers: [ListingOfferDTO]

    enum CodingKeys: String, CodingKey {
        case offers
    }
}

/// Envelope returned by every listing-offer mutation
/// (accept / decline / counter / withdraw / complete). The handler
/// returns `{ offer: {...} }`.
public struct ListingOfferResponse: Decodable, Sendable {
    public let offer: ListingOfferDTO
}

/// One offer from `/api/listings/:listingId/offers`. The handler
/// enriches each row with the buyer + seller user cards
/// (`backend/routes/listingOffers.js:113`).
public struct ListingOfferDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let listingId: String?
    public let buyerId: String?
    public let sellerId: String?
    public let amount: Double?
    public let message: String?
    public let status: String?
    public let counterAmount: Double?
    public let counterMessage: String?
    public let parentOfferId: String?
    public let expiresAt: String?
    public let respondedAt: String?
    public let completedAt: String?
    public let createdAt: String?
    public let updatedAt: String?
    public let buyer: ListingOfferUserDTO?
    public let seller: ListingOfferUserDTO?
    public let checkout: ListingCheckoutSummary?
    /// What it says, in the reader's words; only while `deal_items` is on.
    public let view: ItemOfferView?
    /// Until when the item is held, once it was accepted.
    public let acceptedUntil: String?
    /// Where it stands, in the server's one word; only while `view` is there.
    public let badge: DealBadge?
    /// It is kept for its buyer, and how it changes hands; only while the server keeps things like that.
    public let reservation: ItemReservation?
    /// The buyer's alone, where Pantopus held their card as they had allowed.
    public var receipt: HoldReceiptLink?
    /// Of a sale that is done: whether the reader said already how it was. Nil when the server doesn't say.
    public var reviewLeft: Bool?

    public init(
        id: String,
        listingId: String? = nil,
        buyerId: String? = nil,
        sellerId: String? = nil,
        amount: Double? = nil,
        message: String? = nil,
        status: String? = nil,
        counterAmount: Double? = nil,
        counterMessage: String? = nil,
        parentOfferId: String? = nil,
        expiresAt: String? = nil,
        respondedAt: String? = nil,
        completedAt: String? = nil,
        createdAt: String? = nil,
        updatedAt: String? = nil,
        buyer: ListingOfferUserDTO? = nil,
        seller: ListingOfferUserDTO? = nil,
        checkout: ListingCheckoutSummary? = nil,
        view: ItemOfferView? = nil,
        acceptedUntil: String? = nil,
        badge: DealBadge? = nil,
        reservation: ItemReservation? = nil
    ) {
        self.id = id
        self.listingId = listingId
        self.buyerId = buyerId
        self.sellerId = sellerId
        self.amount = amount
        self.message = message
        self.status = status
        self.counterAmount = counterAmount
        self.counterMessage = counterMessage
        self.parentOfferId = parentOfferId
        self.expiresAt = expiresAt
        self.respondedAt = respondedAt
        self.completedAt = completedAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.buyer = buyer
        self.seller = seller
        self.checkout = checkout
        self.view = view
        self.acceptedUntil = acceptedUntil
        self.badge = badge
        self.reservation = reservation
    }

    enum CodingKeys: String, CodingKey {
        case id, amount, message, status, buyer, seller, checkout, view, badge, reservation, receipt
        case acceptedUntil = "accepted_until"
        case reviewLeft = "review_left"
        case listingId = "listing_id"
        case buyerId = "buyer_id"
        case sellerId = "seller_id"
        case counterAmount = "counter_amount"
        case counterMessage = "counter_message"
        case parentOfferId = "parent_offer_id"
        case expiresAt = "expires_at"
        case respondedAt = "responded_at"
        case completedAt = "completed_at"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }
}

public extension ListingOfferDTO {
    /// Whether money is held on the buyer's card right now, and not charged. The badge alone doesn't say it: while an answer waits it reads
    /// "Ready for approval", and on the day itself "Ready for pickup", both over a card that is held.
    var isCardHeld: Bool {
        if let state = reservation?.now?.state { return ["held", "asked"].contains(state) }
        guard status == "accepted" else { return false }
        return checkout?.state == "authorized" || ["held", "approval", "ready"].contains(badge?.key ?? "")
    }
}

/// Inlined buyer / seller user card on each listing offer. The server names
/// each person by their Local Profile, as the listing names its seller
/// (`displayName`, `avatarUrl`); older servers sent the account columns
/// (`first_name, last_name, username, profile_picture_url`).
public struct ListingOfferUserDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String?
    public let avatarUrl: String?
    public let firstName: String?
    public let lastName: String?
    public let username: String?
    public let profilePictureUrl: String?

    public init(
        id: String,
        displayName: String? = nil,
        avatarUrl: String? = nil,
        firstName: String? = nil,
        lastName: String? = nil,
        username: String? = nil,
        profilePictureUrl: String? = nil
    ) {
        self.id = id
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.firstName = firstName
        self.lastName = lastName
        self.username = username
        self.profilePictureUrl = profilePictureUrl
    }

    enum CodingKeys: String, CodingKey {
        case id, displayName, avatarUrl, username
        case firstName = "first_name"
        case lastName = "last_name"
        case profilePictureUrl = "profile_picture_url"
    }
}

/// Body for `POST /api/listings/:listingId/offers/:offerId/counter`.
/// Body for `POST /api/listings/:listingId/offers` (`createOfferSchema`: amount ≥ 0 or null, message ≤ 500).
public struct CreateListingOfferBody: Encodable, Sendable {
    public let amount: Double?
    public let message: String?

    public init(amount: Double?, message: String?) {
        self.amount = amount
        self.message = message
    }
}

public struct CounterListingOfferBody: Encodable, Sendable {
    public let counterAmount: Double
    public let counterMessage: String?

    public init(counterAmount: Double, counterMessage: String? = nil) {
        self.counterAmount = counterAmount
        self.counterMessage = counterMessage
    }

    enum CodingKeys: String, CodingKey {
        case counterAmount
        case counterMessage
    }
}

/// Buyer-only display state; the intent endpoint remains the payment authority.
public struct ListingCheckoutSummary: Decodable, Sendable, Hashable {
    public let state: String
    public let canContinue: Bool
    public let paymentStatus: String?
    /// While the card is held: the question its owner is asked. Nil while they have to look at a correction first.
    public var confirm: ListingConfirm?

    enum CodingKeys: String, CodingKey {
        case state, confirm
        case canContinue = "can_continue"
        case paymentStatus = "payment_status"
    }
}
