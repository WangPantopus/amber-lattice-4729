//
//  BusinessQuoteRequestDTOs.swift
//  Pantopus
//
//  What the quote routes are sent and what they answer (business Wave C). The
//  card and the whole quote are in `BusinessQuoteDTOs.swift`.
//

import Foundation

// MARK: - The business sends one

/// `POST /api/businesses/:businessId/quotes/preview` body: the draft as typed.
public struct BusinessQuotePreviewRequest: Encodable, Sendable, Hashable {
    /// Nil for a quote request from "What do you need?": the business doesn't know the customer before it quotes.
    public let customerUserId: String?
    public let lineItems: [CreateBusinessInvoiceLineItem]
    public let taxCents: Int?
    public let depositCents: Int?

    private enum CodingKeys: String, CodingKey {
        case customerUserId = "customer_user_id"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case depositCents = "deposit_cents"
    }
}

/// A deposit the server offers for the draft's total ("25%", $80.00).
public struct BusinessQuoteDepositChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let label: String
    public let cents: Int
    public let text: String

    public var id: String {
        label
    }
}

/// A Crew Day invite's preview (`POST /api/dispatch/invites/:id/preview`, addendum `ta-core` 2A.Q) gives the totals and
/// no lines: the same four lines Wave C's preview draws, made from them.
private struct PreviewTotals: Decodable {
    let customerPaysCents: Int?
    let customerPaysText: String?
    let feePct: Double?
    let pantopusFeeCents: Int?
    let pantopusFeeText: String?
    let cardFeeCents: Int?
    let cardFeeText: String?
    let cardFeeNote: String?
    let youGetCents: Int?
    let youGetText: String?

    private enum CodingKeys: String, CodingKey {
        case customerPaysCents = "customer_pays_cents"
        case customerPaysText = "customer_pays_text"
        case feePct = "fee_pct"
        case pantopusFeeCents = "pantopus_fee_cents"
        case pantopusFeeText = "pantopus_fee_text"
        case cardFeeCents = "card_fee_cents"
        case cardFeeText = "card_fee_text"
        case cardFeeNote = "card_fee_note"
        case youGetCents = "you_get_cents"
        case youGetText = "you_get_text"
    }

    var lines: [MoneyLineDTO] {
        guard let pays = customerPaysText, let gets = youGetText else { return [] }
        var out = [MoneyLineDTO(key: "customer_pays", label: "Customer pays", cents: customerPaysCents ?? 0, text: pays)]
        if let fee = pantopusFeeText {
            let pct = feePct.map { " (\(String(format: "%g", $0))%)" } ?? ""
            out.append(MoneyLineDTO(
                key: "pantopus_fee",
                label: "Pantopus keeps\(pct)",
                cents: -(pantopusFeeCents ?? 0),
                text: "\u{2212}\(fee)"
            ))
        }
        if let card = cardFeeText {
            let paid = (cardFeeCents ?? 0) > 0
            out.append(MoneyLineDTO(
                key: "card_fee",
                label: paid ? "Card fee, estimated" : (cardFeeNote ?? "Card fee"),
                cents: -(cardFeeCents ?? 0),
                text: paid ? "\u{2212}\(card)" : card
            ))
        }
        out.append(MoneyLineDTO(key: "you_get", label: "You get", cents: youGetCents ?? 0, text: gets))
        return out
    }
}

/// How a preview splits what the customer pays: the deposit it counted, and what is left after it.
private struct PreviewParts: Decodable {
    let depositText: String?
    let balanceCents: Int?
    let balanceText: String?

    private enum CodingKeys: String, CodingKey {
        case depositText = "deposit_text"
        case balanceCents = "balance_cents"
        case balanceText = "balance_text"
    }
}

/// `POST …/quotes/preview`: what the customer pays and the business gets, and whether the deposit can be sent.
public struct BusinessQuotePreviewResponse: Decodable, Sendable, Hashable {
    public let quote: MoneySendQuoteDTO
    public let payoutsReady: Bool
    public let payoutsText: String?
    /// The deposit this answer counted; nil without one, for one that can't be asked for, and for a Crew Day, which
    /// takes none.
    public let depositText: String?
    /// What is left to pay after the deposit; nil when nothing is.
    public let balanceText: String?
    /// The deposit asked for can't be sent as it is, and why.
    public let depositError: String?
    /// Deposits offered for this total, when the server offers any.
    public let depositChoices: [BusinessQuoteDepositChoiceDTO]
    /// Where the business is: "9:00 AM" in the sheet is its 9:00 AM.
    public let timeZone: String?
    /// On a local request: who brought the customer, which the fee above is for. It goes back with the quote.
    public let feeBasis: String?

    private enum CodingKeys: String, CodingKey {
        case quote
        case feeBasis = "fee_basis"
        case payoutsReady = "payouts_ready"
        case payoutsText = "payouts_text"
        case depositError = "deposit_error"
        case depositChoices = "deposit_choices"
        case timeZone = "time_zone"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let decoded = try c.decode(MoneySendQuoteDTO.self, forKey: .quote)
        if decoded.lines.isEmpty, let totals = try? c.decode(PreviewTotals.self, forKey: .quote), !totals.lines.isEmpty {
            quote = MoneySendQuoteDTO(
                lines: totals.lines,
                feeReason: decoded.feeReason,
                payoutText: decoded.payoutText,
                payoutsReady: decoded.payoutsReady,
                payoutsText: decoded.payoutsText,
                customerPaysCents: decoded.customerPaysCents,
                youGetCents: decoded.youGetCents
            )
        } else {
            quote = decoded
        }
        payoutsReady = (try? c.decodeIfPresent(Bool.self, forKey: .payoutsReady)) ?? quote.payoutsReady
        payoutsText = try? c.decodeIfPresent(String.self, forKey: .payoutsText)
        let parts = try? c.decode(PreviewParts.self, forKey: .quote)
        depositText = parts?.depositText
        balanceText = (parts?.balanceCents ?? 0) > 0 ? parts?.balanceText : nil
        depositError = try? c.decodeIfPresent(String.self, forKey: .depositError)
        depositChoices = (try? c.decodeIfPresent([BusinessQuoteDepositChoiceDTO].self, forKey: .depositChoices)) ?? []
        timeZone = try? c.decodeIfPresent(String.self, forKey: .timeZone)
        feeBasis = try? c.decodeIfPresent(String.self, forKey: .feeBasis)
    }
}

/// `POST /api/businesses/:businessId/quotes` body. With `replacesQuoteId`, the
/// new quote takes that one's place.
public struct SendBusinessQuoteRequest: Encodable, Sendable, Hashable {
    public let customerUserId: String
    public let title: String?
    public let lineItems: [CreateBusinessInvoiceLineItem]
    public let taxCents: Int?
    public let depositCents: Int?
    public let startAt: String?
    public let durationMin: Int?
    public let note: String?
    public let expiresAt: String?
    public let catalogItemId: String?
    public let replacesQuoteId: String?
    public var clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case title, note
        case customerUserId = "customer_user_id"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case depositCents = "deposit_cents"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case expiresAt = "expires_at"
        case catalogItemId = "catalog_item_id"
        case replacesQuoteId = "replaces_quote_id"
        case clientRequestId = "client_request_id"
    }
}

/// `POST …/quotes` → `{ card, room_id, message_id }`.
public struct BusinessQuoteSentResponse: Decodable, Sendable, Hashable {
    public let card: BusinessQuoteCardDTO?
    public let roomId: String?
    public let messageId: String?

    private enum CodingKeys: String, CodingKey {
        case card
        case roomId = "room_id"
        case messageId = "message_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        card = try? c.decodeIfPresent(BusinessQuoteCardDTO.self, forKey: .card)
        roomId = try? c.decodeIfPresent(String.self, forKey: .roomId)
        messageId = try? c.decodeIfPresent(String.self, forKey: .messageId)
    }
}

/// `POST …/quotes/:quoteId/withdraw` body: the state the business saw, so taking back a sent quote never cancels one
/// accepted a moment before.
public struct BusinessQuoteWithdrawRequest: Encodable, Sendable, Hashable {
    public let expectedState: String

    private enum CodingKeys: String, CodingKey {
        case expectedState = "expected_state"
    }
}

// MARK: - The job's visit

/// `POST …/quotes/:quoteId/visit` body: the time the business picked. Without a length, the server takes the quote's
/// own, else the service's.
public struct BusinessQuoteVisitRequest: Encodable, Sendable, Hashable {
    public let startAt: String
    public let durationMin: Int?
    /// One for each try at a time: the same again after a lost answer books nothing twice.
    public var clientRequestId: String?

    private enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case durationMin = "duration_min"
        case clientRequestId = "client_request_id"
    }
}

/// `POST …/quotes/:quoteId/visit` → `{ card, booking_id }`.
public struct BusinessQuoteVisitResponse: Decodable, Sendable, Hashable {
    public let card: BusinessQuoteCardDTO
    public let bookingId: String?

    private enum CodingKeys: String, CodingKey {
        case card
        case bookingId = "booking_id"
    }
}

// MARK: - The final bill

/// `POST …/quotes/:quoteId/bill` and `…/bill/preview` body: what the business adds to the bill the server filled in.
public struct BusinessQuoteBillRequest: Encodable, Sendable, Hashable {
    public let extraLines: [CreateBusinessInvoiceLineItem]?
    public let taxCents: Int?
    public let tipsOn: Bool?
    public let dueDate: String?
    /// Left out of a preview.
    public var clientRequestId: String?

    private enum CodingKeys: String, CodingKey {
        case extraLines = "extra_lines"
        case taxCents = "tax_cents"
        case tipsOn = "tips_on"
        case dueDate = "due_date"
        case clientRequestId = "client_request_id"
    }
}

/// The bill as it would be sent.
public struct BusinessQuoteBillDTO: Decodable, Sendable, Hashable {
    public let lines: [BusinessQuoteLineDTO]
    public let subtotalText: String?
    public let taxCents: Int
    public let taxText: String?
    public let totalText: String?
    public let depositPaidText: String?
    public let tipsOn: Bool
    public let tipsAvailable: Bool

    private enum CodingKeys: String, CodingKey {
        case lines
        case subtotalText = "subtotal_text"
        case taxCents = "tax_cents"
        case taxText = "tax_text"
        case totalText = "total_text"
        case depositPaidText = "deposit_paid_text"
        case tipsOn = "tips_on"
        case tipsAvailable = "tips_available"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = (try? c.decodeIfPresent([BusinessQuoteLineDTO].self, forKey: .lines)) ?? []
        subtotalText = try? c.decodeIfPresent(String.self, forKey: .subtotalText)
        taxCents = (try? c.decodeIfPresent(Int.self, forKey: .taxCents)) ?? 0
        taxText = try? c.decodeIfPresent(String.self, forKey: .taxText)
        totalText = try? c.decodeIfPresent(String.self, forKey: .totalText)
        depositPaidText = try? c.decodeIfPresent(String.self, forKey: .depositPaidText)
        tipsOn = (try? c.decodeIfPresent(Bool.self, forKey: .tipsOn)) ?? false
        tipsAvailable = (try? c.decodeIfPresent(Bool.self, forKey: .tipsAvailable)) ?? false
    }
}

/// `POST …/quotes/:quoteId/bill/preview` → the bill and what the business gets.
public struct BusinessQuoteBillPreviewResponse: Decodable, Sendable, Hashable {
    public let bill: BusinessQuoteBillDTO
    public let quote: MoneySendQuoteDTO?
    public let payoutsReady: Bool
    public let payoutsText: String?

    private enum CodingKeys: String, CodingKey {
        case bill, quote
        case payoutsReady = "payouts_ready"
        case payoutsText = "payouts_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bill = try c.decode(BusinessQuoteBillDTO.self, forKey: .bill)
        quote = try? c.decodeIfPresent(MoneySendQuoteDTO.self, forKey: .quote)
        payoutsReady = (try? c.decodeIfPresent(Bool.self, forKey: .payoutsReady)) ?? true
        payoutsText = try? c.decodeIfPresent(String.self, forKey: .payoutsText)
    }
}

// MARK: - The customer answers

/// `POST /api/quotes/:quoteId/accept` body: the total the customer saw.
public struct BusinessQuoteAcceptRequest: Encodable, Sendable, Hashable {
    public let expectedTotalCents: Int

    private enum CodingKeys: String, CodingKey {
        case expectedTotalCents = "expected_total_cents"
    }
}

/// `POST /api/quotes/:quoteId/accept` → `{ card, pay }`: with a deposit, the invoice to pay now.
public struct BusinessQuoteAcceptResponse: Decodable, Sendable, Hashable {
    public struct Pay: Decodable, Sendable, Hashable {
        public let invoiceId: String

        private enum CodingKeys: String, CodingKey {
            case invoiceId = "invoice_id"
        }
    }

    public let card: BusinessQuoteCardDTO
    public let pay: Pay?
}

/// `POST /api/quotes/:quoteId/decline` body.
public struct BusinessQuoteDeclineRequest: Encodable, Sendable, Hashable {
    public let reason: String?
}

/// `{ card }` from the quote routes.
public struct BusinessQuoteCardResponse: Decodable, Sendable, Hashable {
    public let card: BusinessQuoteCardDTO
}

/// One of the customer's own quotes, with the message it came in.
struct MyQuoteDTO: Decodable {
    let card: BusinessQuoteCardDTO
    let roomId: String?
    let messageId: String?
    let createdAt: String

    private enum CodingKeys: String, CodingKey {
        case roomId = "room_id"
        case messageId = "message_id"
        case createdAt = "created_at"
    }

    init(from decoder: any Decoder) throws {
        card = try BusinessQuoteCardDTO(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        roomId = try c.decodeIfPresent(String.self, forKey: .roomId)
        messageId = try c.decodeIfPresent(String.self, forKey: .messageId)
        createdAt = try c.decode(String.self, forKey: .createdAt)
    }
}

/// `GET /api/quotes/mine`: a page of them. Every one has to be read: a quote left out would look like none was sent.
struct MyQuotesResponse: Decodable {
    let quotes: [MyQuoteDTO]
    let nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case quotes
        case nextCursor = "next_cursor"
    }
}

/// `GET /api/businesses/:businessId/quotes`: a page of the quotes the business sent.
public struct BusinessQuotesResponse: Decodable, Sendable {
    public let quotes: [BusinessQuoteCardDTO]
    public let nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case quotes
        case nextCursor = "next_cursor"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        quotes = c.lossyList(BusinessQuoteCardDTO.self, forKey: .quotes)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
    }
}

/// A refusal that also says what the quote is now: `{ error, code, card }`; one that names Pantopus support says where
/// that is (`support_url`).
public struct BusinessQuoteRefusalBody: Decodable, Sendable, Hashable {
    public let code: String?
    public let card: BusinessQuoteCardDTO?
    /// The email to support about this quote, opened by "Contact Pantopus support" in the sentence.
    public let supportUrl: URL?

    private enum CodingKeys: String, CodingKey {
        case code, card
        case supportUrl = "support_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = try? c.decodeIfPresent(String.self, forKey: .code)
        card = try? c.decodeIfPresent(BusinessQuoteCardDTO.self, forKey: .card)
        // Only an email or a secure page.
        let link = (try? c.decodeIfPresent(String.self, forKey: .supportUrl)).flatMap { URL(string: $0) }
        supportUrl = ["mailto", "https"].contains(link?.scheme?.lowercased() ?? "") ? link : nil
    }

    /// Calling a job off stopped at its deposit's refund: still on its way (`refund_pending`, Try again), or one only
    /// Pantopus support can make.
    public var isRefundProblem: Bool {
        supportUrl != nil || ["refund_pending", "refund_window_closed", "disputed", "refund_failed"].contains(code ?? "")
    }

    static func from(_ error: any Error) -> BusinessQuoteRefusalBody? {
        guard let data = MoneyErrorBody.rawBody(of: error)?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(BusinessQuoteRefusalBody.self, from: data)
    }
}
