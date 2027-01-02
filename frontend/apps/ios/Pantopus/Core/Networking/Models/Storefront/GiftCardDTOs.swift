//
//  GiftCardDTOs.swift
//  Pantopus
//
//  A business's own gift cards (Phase C1). The server sends any of this only while they are on for the person: without
//  the keys, or with a 404, nothing about them is drawn. A card's code is never in an answer.
//

import Foundation

/// `gift_cards` on a business's public page: it sells them.
public struct GiftCardOfferDTO: Decodable, Sendable, Hashable {
    public let minCents: Int
    public let maxCents: Int
    /// The amounts to pick from.
    public let presets: [Int]
    /// What it can pay for, and what comes back on it: the server's sentences, the same on every platform.
    public let worksText: String?
    public let backText: String?

    private enum CodingKeys: String, CodingKey {
        case available
        case minCents = "min_cents"
        case maxCents = "max_cents"
        case presets = "preset_cents"
        case worksText = "works_text"
        case backText = "back_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard c.lenient(Bool.self, forKey: .available) == true else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Not sold here"))
        }
        minCents = c.lenient(Int.self, forKey: .minCents) ?? 500
        maxCents = c.lenient(Int.self, forKey: .maxCents) ?? 50000
        presets = c.lenient([Int].self, forKey: .presets) ?? [1000, 2500, 5000, 10000]
        worksText = c.lenient(String.self, forKey: .worksText)
        backText = c.lenient(String.self, forKey: .backText)
    }
}

public struct GiftCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum Status: String, Sendable, Hashable {
        case pendingPayment = "pending_payment"
        case active
        case depleted
        case other
    }

    public let id: String
    public let business: RewardBusinessDTO
    /// "PNT-••••-••••-7K2M".
    public let maskedCode: String?
    public let last4: String
    public let initialText: String
    public let balanceCents: Int
    public let balanceText: String
    public let status: Status
    public let recipientName: String?
    public let note: String?
    /// The first name of whoever gave it.
    public let fromName: String?
    /// An order nobody has accepted yet holds part of it, in words.
    public let heldNote: String?

    private enum CodingKeys: String, CodingKey {
        case id, business, last4, status
        case maskedCode = "code_masked"
        case initialText = "initial_text"
        case balanceCents = "balance_cents"
        case balanceText = "balance_text"
        case recipientName = "recipient_name"
        case note = "personal_note"
        case fromName = "from_name"
        case heldNote = "held_note"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        business = try c.decode(RewardBusinessDTO.self, forKey: .business)
        maskedCode = c.lenient(String.self, forKey: .maskedCode)
        last4 = c.lenient(String.self, forKey: .last4) ?? ""
        balanceCents = c.lenient(Int.self, forKey: .balanceCents) ?? 0
        balanceText = try c.decode(String.self, forKey: .balanceText)
        initialText = c.lenient(String.self, forKey: .initialText) ?? balanceText
        status = c.lenient(String.self, forKey: .status).flatMap(Status.init(rawValue:)) ?? .other
        recipientName = c.lenient(String.self, forKey: .recipientName)
        note = c.lenient(String.self, forKey: .note)
        fromName = c.lenient(String.self, forKey: .fromName)
        heldNote = c.lenient(String.self, forKey: .heldNote)
    }
}

/// `GET /api/gift-cards/mine`: the ones this person added, those with money on them first.
public struct MyGiftCardsResponse: Decodable, Sendable, Hashable {
    public let giftCards: [GiftCardDTO]
    /// Where the cards work and what comes back on them.
    public let aboutText: String?
    /// Nil from an older server, or when it couldn't be read just now.
    public let lowBalance: GiftCardReminderDTO?

    private enum CodingKeys: String, CodingKey {
        case giftCards = "gift_cards"
        case aboutText = "about_text"
        case lowBalance = "low_balance"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        giftCards = c.lossyList(GiftCardDTO.self, forKey: .giftCards)
        aboutText = c.lenient(String.self, forKey: .aboutText)
        lowBalance = c.lenient(GiftCardReminderDTO.self, forKey: .lowBalance)
    }
}

/// "Tell me when a gift card gets low": off until the person turns it on. Its words are the server's.
public struct GiftCardReminderDTO: Decodable, Sendable, Hashable {
    public let on: Bool
    public let title: String
    public let text: String
}

/// `{ low_balance }` from turning it on or off.
public struct GiftCardReminderResponse: Decodable, Sendable, Hashable {
    public let lowBalance: GiftCardReminderDTO

    private enum CodingKeys: String, CodingKey {
        case lowBalance = "low_balance"
    }
}

public struct GiftCardReminderBody: Encodable, Sendable, Hashable {
    public let on: Bool
}

/// `{ gift_card }` from adding one and from confirming a purchase.
public struct GiftCardResponse: Decodable, Sendable, Hashable {
    public let giftCard: GiftCardDTO
    public let alreadyClaimed: Bool

    private enum CodingKeys: String, CodingKey {
        case giftCard = "gift_card"
        case alreadyClaimed = "already_claimed"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        giftCard = try c.decode(GiftCardDTO.self, forKey: .giftCard)
        alreadyClaimed = c.lenient(Bool.self, forKey: .alreadyClaimed) ?? false
    }
}

public struct GiftCardClaimBody: Encodable, Sendable, Hashable {
    public let code: String
}

public struct GiftCardPurchaseBody: Encodable, Sendable, Hashable {
    public let amountCents: Int
    public let clientRequestId: String
    public let recipientEmail: String?
    public let recipientName: String?
    public let note: String?
    /// How the buyer came to the business, as an order says it.
    public let wayIn: String?

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
        case clientRequestId = "client_request_id"
        case recipientEmail = "recipient_email"
        case recipientName = "recipient_name"
        case note = "personal_note"
        case wayIn = "way_in"
    }
}

public struct GiftCardPurchaseResponse: Decodable, Sendable, Hashable {
    public let giftCard: GiftCardDTO
    public let payment: StorefrontOrderPlacedResponse.Payment?

    private enum CodingKeys: String, CodingKey {
        case payment
        case giftCard = "gift_card"
    }
}

/// A gift card on an order's price: what it pays and what is left on it.
public struct GiftCardPreviewDTO: Decodable, Sendable, Hashable {
    public let applied: Bool
    public let last4: String?
    /// "-$12.00": it comes off what is paid.
    public let appliedText: String?
    public let remainingCents: Int?
    public let remainingText: String?
    /// Why it isn't on the price.
    public let error: String?

    private enum CodingKeys: String, CodingKey {
        case applied, last4, error
        case appliedText = "applied_text"
        case remainingCents = "remaining_balance_cents"
        case remainingText = "remaining_balance_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        applied = c.lenient(Bool.self, forKey: .applied) ?? false
        last4 = c.lenient(String.self, forKey: .last4)
        appliedText = c.lenient(String.self, forKey: .appliedText)
        remainingCents = c.lenient(Int.self, forKey: .remainingCents)
        remainingText = c.lenient(String.self, forKey: .remainingText)
        error = c.lenient(String.self, forKey: .error)
    }
}

/// What a gift card paid of an order, and what came back to it.
public struct OrderGiftCardDTO: Decodable, Sendable, Hashable {
    public let last4: String?
    public let appliedCents: Int
    public let appliedText: String?
    public let refundedCents: Int
    public let refundedText: String?
    /// Where it isn't the gift card first: how a refund goes back, in the server's words.
    public let refundText: String?

    private enum CodingKeys: String, CodingKey {
        case last4
        case appliedCents = "applied_cents"
        case appliedText = "applied_text"
        case refundedCents = "refunded_cents"
        case refundedText = "refunded_text"
        case refundText = "refund_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        last4 = c.lenient(String.self, forKey: .last4)
        appliedCents = c.lenient(Int.self, forKey: .appliedCents) ?? 0
        appliedText = c.lenient(String.self, forKey: .appliedText)
        refundedCents = c.lenient(Int.self, forKey: .refundedCents) ?? 0
        refundedText = c.lenient(String.self, forKey: .refundedText)
        refundText = c.lenient(String.self, forKey: .refundText)
    }
}

public extension BusinessStatementDTO {
    struct GiftCardOrders: Decodable, Sendable, Hashable {
        public let orders: Int
        public let paidCents: Int

        private enum CodingKeys: String, CodingKey {
            case orders
            case paidCents = "paid_cents"
        }
    }
}
