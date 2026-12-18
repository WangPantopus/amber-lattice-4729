//
//  BusinessInvoiceResponse.swift
//  Pantopus
//
//  The one-invoice envelope, moved out of `BusinessInvoiceDTOs.swift` when it
//  gained the payer's `review` (Growth G2.3).
//

import Foundation

/// `GET /api/businesses/invoices/{id}` and
/// `POST /api/businesses/invoices/{id}/confirm` both return `{ invoice }`;
/// the read also carries `pay`, the server's quote for the payer (nil on the
/// biller-side routes and for a plan's check).
public struct BusinessInvoiceResponse: Decodable, Sendable, Hashable {
    public let invoice: BusinessInvoiceDTO
    public let pay: InvoicePayQuoteDTO?
    /// On the payer's read of a paid invoice from a business: whether they can review it (Growth G2.3). Nil from an
    /// older server.
    public let review: PaidInvoiceReviewDTO?
    /// The green screen to show the staff, when a pay-link or counter payment is confirmed.
    public let paidScreen: PaidScreenDTO?

    private enum CodingKeys: String, CodingKey {
        case invoice
        case pay
        case review
        case paidScreen = "paid_screen"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        invoice = try container.decode(BusinessInvoiceDTO.self, forKey: .invoice)
        pay = try container.decodeIfPresent(InvoicePayQuoteDTO.self, forKey: .pay)
        review = try? container.decodeIfPresent(PaidInvoiceReviewDTO.self, forKey: .review)
        paidScreen = container.lenient(PaidScreenDTO.self, forKey: .paidScreen)
    }

    public init(invoice: BusinessInvoiceDTO, pay: InvoicePayQuoteDTO? = nil, review: PaidInvoiceReviewDTO? = nil) {
        self.invoice = invoice
        self.pay = pay
        self.review = review
        paidScreen = nil
    }
}
