//
//  BusinessReviewDTOs.swift
//  Pantopus
//
//  Reviews from people who paid a business (business Wave C): what someone can
//  review there now, the review they post, and what comes back. Shapes from
//  `backend/routes/reviews.js`. The server decides who may review and who is a
//  "Paid customer"; nothing here works it out.
//

import Foundation

/// Something this person can review at the business now.
public struct EligibleReviewDTO: Decodable, Sendable, Hashable, Identifiable {
    /// Sent back with the stars exactly as it came (`{ "invoice_id": "…" }`).
    public let post: [String: String]
    /// "How was Marlow & Co.?"
    public let prompt: String?
    /// "You paid $320.00 on Dec 3"
    public let detailText: String?
    /// The review will say "Paid customer".
    public let paidCustomer: Bool

    private enum CodingKeys: String, CodingKey {
        case post, prompt
        case detailText = "detail_text"
        case paidCustomer = "paid_customer"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        post = try c.decode([String: String].self, forKey: .post)
        prompt = try? c.decodeIfPresent(String.self, forKey: .prompt)
        detailText = try? c.decodeIfPresent(String.self, forKey: .detailText)
        paidCustomer = (try? c.decodeIfPresent(Bool.self, forKey: .paidCustomer)) ?? false
    }

    public init(post: [String: String], prompt: String? = nil, detailText: String? = nil, paidCustomer: Bool = false) {
        self.post = post
        self.prompt = prompt
        self.detailText = detailText
        self.paidCustomer = paidCustomer
    }

    public var id: String {
        post.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "&")
    }

    /// It is about this invoice, quote or booking.
    public func isAbout(_ id: String) -> Bool {
        post.values.contains { $0.caseInsensitiveCompare(id) == .orderedSame }
    }
}

/// `review` on the payer's read of a paid invoice (Growth G2.3): whether they can review the business for it now.
/// Absent on an older server, and whenever there is nothing to say.
public struct PaidInvoiceReviewDTO: Decodable, Sendable, Hashable {
    public let eligible: Bool
    public let alreadyReviewed: Bool
    /// Sent back with the stars exactly as it came (`{ "invoice_id": "…" }`); nil when it can't be reviewed.
    public let post: [String: String]?
    /// The invoice that was paid, which its PDF receipt is read by.
    public let invoiceId: String?
    /// "How was Marlow & Co.?"
    public let prompt: String?
    public let detailText: String?
    public let paidCustomer: Bool

    private enum CodingKeys: String, CodingKey {
        case eligible, post, prompt
        case invoiceId = "invoice_id"
        case alreadyReviewed = "already_reviewed"
        case detailText = "detail_text"
        case paidCustomer = "paid_customer"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        eligible = (try? c.decodeIfPresent(Bool.self, forKey: .eligible)) ?? false
        alreadyReviewed = (try? c.decodeIfPresent(Bool.self, forKey: .alreadyReviewed)) ?? false
        post = try? c.decodeIfPresent([String: String].self, forKey: .post)
        invoiceId = try? c.decodeIfPresent(String.self, forKey: .invoiceId)
        prompt = try? c.decodeIfPresent(String.self, forKey: .prompt)
        detailText = try? c.decodeIfPresent(String.self, forKey: .detailText)
        paidCustomer = (try? c.decodeIfPresent(Bool.self, forKey: .paidCustomer)) ?? false
    }

    /// What to review, when it can be and hasn't been.
    public var ask: EligibleReviewDTO? {
        guard eligible, !alreadyReviewed, let post, !post.isEmpty else { return nil }
        return EligibleReviewDTO(post: post, prompt: prompt, detailText: detailText, paidCustomer: paidCustomer)
    }
}

/// `GET /api/reviews/eligible?business_id=` → what can be reviewed now, newest first.
public struct EligibleReviewsResponse: Decodable, Sendable, Hashable {
    public let eligible: [EligibleReviewDTO]

    private enum CodingKeys: String, CodingKey {
        case eligible
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // One that can't be read is left out; the rest still count.
        eligible = ((try? c.decodeIfPresent([Lossy].self, forKey: .eligible)) ?? []).compactMap(\.value)
    }

    private struct Lossy: Decodable {
        let value: EligibleReviewDTO?

        init(from decoder: any Decoder) throws {
            value = try? EligibleReviewDTO(from: decoder)
        }
    }
}

/// `POST /api/reviews` body: what it is about, as the server named it, with the stars and the words.
public struct CreateBusinessReviewBody: Encodable, Sendable, Hashable {
    public let post: [String: String]
    public let rating: Int
    public let comment: String?

    private struct Key: CodingKey {
        let stringValue: String
        let intValue: Int? = nil

        init(stringValue: String) {
            self.stringValue = stringValue
        }

        init?(intValue _: Int) {
            nil
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        for (name, value) in post {
            try c.encode(value, forKey: Key(stringValue: name))
        }
        try c.encode(rating, forKey: Key(stringValue: "rating"))
        try c.encodeIfPresent(comment, forKey: Key(stringValue: "comment"))
    }
}

/// `POST /api/reviews` → the saved review and the business's rating with it (200 for a retry, 201 the first time).
public struct BusinessReviewPostedResponse: Decodable, Sendable, Hashable {
    public struct Rating: Decodable, Sendable, Hashable {
        public let averageRating: Double?
        public let reviewCount: Int?

        private enum CodingKeys: String, CodingKey {
            case averageRating = "average_rating"
            case reviewCount = "review_count"
        }
    }

    private struct Saved: Decodable {
        let id: String?
    }

    public let business: Rating?
    /// The saved review, for its photos.
    public let reviewId: String?

    private enum CodingKeys: String, CodingKey {
        case business, review
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        business = try? c.decodeIfPresent(Rating.self, forKey: .business)
        reviewId = (try? c.decodeIfPresent(Saved.self, forKey: .review))?.id
    }
}
