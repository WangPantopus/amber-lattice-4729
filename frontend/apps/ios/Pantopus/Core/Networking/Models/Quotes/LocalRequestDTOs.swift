//
//  LocalRequestDTOs.swift
//  Pantopus
//
//  Shapes of `backend/routes/localRequests.js` (`LocalRequestEndpoints`). What can be chosen, what fits, the words and the
//  price are the server's.
//

import Foundation

/// A kind of work a business can choose.
public struct LocalRequestKindDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    /// False for licensed work without that license in force.
    public let available: Bool

    public var id: String {
        key
    }
}

/// `GET …/local-requests`.
public struct LocalRequestSettingsDTO: Decodable, Sendable, Hashable {
    public struct Options: Decodable, Sendable, Hashable {
        public let kinds: [LocalRequestKindDTO]
        public let radiusMiles: [Int]
        public let perDay: [Int]
        public let maxKinds: Int

        private enum CodingKeys: String, CodingKey {
            case kinds
            case radiusMiles = "radius_miles"
            case perDay = "per_day"
            case maxKinds = "max_kinds"
        }
    }

    public let on: Bool
    public let kinds: [String]
    public let radiusMiles: Int
    public let perDay: Int
    public let minJobCents: Int?
    public let paused: Bool
    /// Nil while it is paused until somebody starts it again.
    public let pausedUntil: String?
    public let pausedUntilText: String?
    /// Sent back with a change, so it never goes over somebody else's.
    public let revision: Int
    /// What keeps tasks from being shown, the first to do first. A later server may name one this app doesn't know.
    public let needs: [String]
    public let kindsWithoutLicence: [String]
    public let options: Options

    private enum CodingKeys: String, CodingKey {
        case on, kinds, paused, revision, needs, options
        case radiusMiles = "radius_miles"
        case perDay = "per_day"
        case minJobCents = "min_job_cents"
        case pausedUntil = "paused_until"
        case pausedUntilText = "paused_until_text"
        case kindsWithoutLicence = "kinds_without_licence"
    }
}

/// `PUT …/local-requests` body.
public struct SaveLocalRequestSettings: Encodable, Sendable, Hashable {
    public let expectedRevision: Int
    public let on: Bool
    public let kinds: [String]
    public let radiusMiles: Int
    public let perDay: Int
    public let minJobCents: Int?

    private enum CodingKeys: String, CodingKey {
        case on, kinds
        case expectedRevision = "expected_revision"
        case radiusMiles = "radius_miles"
        case perDay = "per_day"
        case minJobCents = "min_job_cents"
    }

    /// The server asks for every key: no smallest job goes as null.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(expectedRevision, forKey: .expectedRevision)
        try c.encode(on, forKey: .on)
        try c.encode(kinds, forKey: .kinds)
        try c.encode(radiusMiles, forKey: .radiusMiles)
        try c.encode(perDay, forKey: .perDay)
        try c.encode(minJobCents, forKey: .minJobCents)
    }
}

/// `POST …/local-requests/pause` body: `tomorrow`, `monday` or `open`; null starts again.
public struct PauseLocalRequests: Encodable, Sendable, Hashable {
    public let expectedRevision: Int
    public let until: String?

    private enum CodingKeys: String, CodingKey {
        case until
        case expectedRevision = "expected_revision"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(expectedRevision, forKey: .expectedRevision)
        try c.encode(until, forKey: .until)
    }
}

/// A public task as the business may read it: the area and about how far, never the address, a name or how many others
/// have it.
public struct LocalRequestDTO: Decodable, Sendable, Hashable, Identifiable {
    /// The public task's id.
    public let id: String
    public let title: String
    public let description: String
    public let kindLabel: String
    /// "about 3 mi".
    public let distanceText: String?
    public let whenText: String?
    public let priceText: String

    private enum CodingKeys: String, CodingKey {
        case id, title, description
        case kindLabel = "kind_label"
        case distanceText = "distance_text"
        case whenText = "when_text"
        case priceText = "price_text"
    }
}

/// `GET …/local-requests/open`.
public struct LocalRequestListDTO: Decodable, Sendable, Hashable {
    public let leads: [LocalRequestDTO]
    public let on: Bool
    public let paused: Bool
    public let pausedUntilText: String?

    private enum CodingKeys: String, CodingKey {
        case leads, on, paused
        case pausedUntilText = "paused_until_text"
    }
}

/// `POST …/local-requests/:gigId/quote` body: a quote, without who it is for (the server knows, and doesn't say), and who
/// brought the customer as the preview said it, since that decides the fee that was shown.
public struct LocalRequestQuote: Encodable, Sendable, Hashable {
    public let feeBasis: String
    public let title: String?
    public let lineItems: [CreateBusinessInvoiceLineItem]
    public let taxCents: Int?
    public let depositCents: Int?
    public let startAt: String?
    public let durationMin: Int?
    public let note: String?
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case title, note
        case feeBasis = "fee_basis"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case depositCents = "deposit_cents"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case expiresAt = "expires_at"
    }

    init(_ draft: SendBusinessQuoteRequest, feeBasis: String) {
        self.feeBasis = feeBasis
        title = draft.title
        lineItems = draft.lineItems
        taxCents = draft.taxCents
        depositCents = draft.depositCents
        startAt = draft.startAt
        durationMin = draft.durationMin
        note = draft.note
        expiresAt = draft.expiresAt
    }
}

/// `POST …/local-requests/:gigId/pass` body: `too_far`, `too_busy`, `not_our_work`, `price`, or nothing said.
public struct PassLocalRequest: Encodable, Sendable, Hashable {
    public let reason: String?
}
