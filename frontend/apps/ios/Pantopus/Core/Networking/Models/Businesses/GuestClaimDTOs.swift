//
//  GuestClaimDTOs.swift
//  Pantopus
//

import Foundation

/// `POST /api/public/guest-claim/preview`: what a claim link is for.
public struct GuestClaimPreviewDTO: Decodable, Sendable, Hashable {
    /// `open` or `claimed`.
    public let status: String
    public let business: Business?
    public let title: String?
    public let amountText: String?
    public let paidText: String?

    public struct Business: Decodable, Sendable, Hashable {
        public let name: String
        public let logoUrl: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case logoUrl = "logo_url"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case status, business, title
        case amountText = "amount_text"
        case paidText = "paid_text"
    }
}

/// `POST /api/public/guest-claim`: it is theirs now.
public struct GuestClaimDTO: Decodable, Sendable {
    /// "Saved to Pantopus."
    public let text: String?
    public let business: Business?
    /// Where it is now, a path the app opens.
    public let link: String?
    public let review: PaidInvoiceReviewDTO?

    public struct Business: Decodable, Sendable {
        public let name: String?
    }

    private enum CodingKeys: String, CodingKey {
        case text, business, link, review
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = c.lenient(String.self, forKey: .text)
        business = c.lenient(Business.self, forKey: .business)
        link = c.lenient(String.self, forKey: .link)
        review = c.lenient(PaidInvoiceReviewDTO.self, forKey: .review)
    }
}
