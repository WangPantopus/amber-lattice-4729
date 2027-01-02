//
//  QuoteVisitDTOs.swift
//  Pantopus
//
//  A booking that is a quote's visit: what the host bookings surface reads about it.
//

import Foundation

/// `quote_visit` on a business's booking that is a quote's visit (decision 1).
public struct QuoteVisitDTO: Decodable, Sendable, Hashable {
    public let quoteId: String
    public let roomId: String?
    /// What Cancel offers, while it is offered; empty otherwise.
    public let cancelChoices: [QuoteVisitChoiceDTO]

    private enum CodingKeys: String, CodingKey {
        case quoteId = "quote_id"
        case roomId = "room_id"
        case cancelChoices = "cancel_choices"
    }

    public init(quoteId: String, roomId: String?, cancelChoices: [QuoteVisitChoiceDTO]) {
        self.quoteId = quoteId
        self.roomId = roomId
        self.cancelChoices = cancelChoices
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        quoteId = try c.decode(String.self, forKey: .quoteId)
        roomId = c.lenient(String.self, forKey: .roomId)
        cancelChoices = c.lenient([QuoteVisitChoiceDTO].self, forKey: .cancelChoices) ?? []
    }
}

/// One of Cancel's two choices on a quote's visit, in the server's words.
public struct QuoteVisitChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    /// `unschedule` · `cancel_job`; sent back as `intent`.
    public let key: String
    public let label: String
    public let detail: String?
    public let available: Bool
    /// Why it is off, when it is.
    public let whyNot: String?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, detail, available
        case whyNot = "why_not"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        detail = c.lenient(String.self, forKey: .detail)
        available = c.lenient(Bool.self, forKey: .available) ?? false
        whyNot = c.lenient(String.self, forKey: .whyNot)
    }
}

/// `POST /bookings/:id/cancel` on a quote's visit → `{ booking, quote_card }`: only the card's words are read here.
public struct QuoteVisitCancelResponse: Decodable, Sendable {
    public let quoteCard: QuoteVisitCardWords?

    private enum CodingKeys: String, CodingKey {
        case quoteCard = "quote_card"
    }
}

/// What the business's quote card says after its visit was unscheduled or its job cancelled.
public struct QuoteVisitCardWords: Decodable, Sendable, Hashable {
    public let label: String?
    public let visitText: String?

    private enum CodingKeys: String, CodingKey {
        case label
        case visitText = "visit_text"
    }
}

/// A refusal's body on a quote's visit: the sentence, and what the choices are now or where support is.
public struct QuoteVisitRefusalBody: Decodable, Sendable {
    public let error: String?
    public let message: String?
    public let cancelChoices: [QuoteVisitChoiceDTO]?
    public let supportUrl: String?

    private enum CodingKeys: String, CodingKey {
        case error, message
        case cancelChoices = "cancel_choices"
        case supportUrl = "support_url"
    }
}
