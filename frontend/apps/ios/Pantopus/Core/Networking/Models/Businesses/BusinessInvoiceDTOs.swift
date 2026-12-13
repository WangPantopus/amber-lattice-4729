//
//  BusinessInvoiceDTOs.swift
//  Pantopus
//
//  Decodable models for the business-invoice routes in
//  `backend/routes/businessMoney.js` (`/api/businesses/invoices/*` for the
//  recipient, `/api/businesses/:id/invoices` for the biller). Columns
//  mirror the `BusinessInvoice` table (`database/schema.sql:5107`):
//  `line_items` jsonb + `subtotal_cents` / `fee_cents` / `total_cents` /
//  `currency` / `status` / `due_date` / `memo` / `paid_at`. Money is only
//  ever *formatted* on the client — never re-derived.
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

    private enum CodingKeys: String, CodingKey {
        case invoice
        case pay
        case review
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        invoice = try container.decode(BusinessInvoiceDTO.self, forKey: .invoice)
        pay = try container.decodeIfPresent(InvoicePayQuoteDTO.self, forKey: .pay)
        review = try? container.decodeIfPresent(PaidInvoiceReviewDTO.self, forKey: .review)
    }

    public init(invoice: BusinessInvoiceDTO, pay: InvoicePayQuoteDTO? = nil, review: PaidInvoiceReviewDTO? = nil) {
        self.invoice = invoice
        self.pay = pay
        self.review = review
    }
}

/// `GET /api/businesses/invoices/received` — route
/// `backend/routes/businessMoney.js:97`.
public struct BusinessInvoicesResponse: Decodable, Sendable, Hashable {
    public let invoices: [BusinessInvoiceDTO]
}

/// One `BusinessInvoice` row plus the joined billing business.
public struct BusinessInvoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let businessUserId: String?
    public let recipientUserId: String?
    public let gigId: String?
    public let lineItems: [BusinessInvoiceLineItemDTO]
    /// Sum of the line items, in cents (server-computed).
    public let subtotalCents: Int
    /// Platform fee, in cents. Deducted from the *business* payout — it is
    /// NOT added to what the recipient owes.
    public let feeCents: Int
    /// What the recipient owes, in cents.
    public let totalCents: Int
    /// ISO-4217, lowercase server-side (`'usd'`).
    public let currency: String?
    /// `draft | sent | viewed | paid | void | overdue`.
    public let status: String
    public let dueDate: String?
    public let memo: String?
    public let createdAt: String?
    public let paidAt: String?
    public let business: BusinessInvoicePartyDTO?
    /// Joined only on the biller-side list/detail reads. Nil on the
    /// recipient-side routes, which join `business` instead. A pay-link or
    /// counter payer shows as a first name and an initial ("Dana L.").
    public let recipient: BusinessInvoicePartyDTO?
    /// `invoice` · `pay_link` · `counter_qr` (biller-side reads).
    public let kind: String?
    /// The open pay-link's address; nil once paid or void, and for invoices.
    public let payLinkUrl: String?
    public let tipCents: Int
    public let taxCents: Int
    public let refundedCents: Int
    public let tipsOn: Bool
    /// The payment behind the invoice; set once a payment was started, so
    /// only a `paid` row has a payment to open.
    public let paymentId: String?
    /// The staff's own note of who a pay-link is for.
    public let customerLabel: String?
    public let recipientEmail: String?
    /// Money loop (recipient reads): who asked (a business, or a person by
    /// their chat name), the state and the server's words for it.
    public let from: MoneyPartyDTO?
    /// `to_pay` · `paid` · `cancelled` · `declined` · `refunded` · `partly_refunded`.
    public let state: String?
    public let label: String?
    /// `person_request` · `person_pay` for money between two people.
    public let wayIn: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case businessUserId = "business_user_id"
        case recipientUserId = "recipient_user_id"
        case gigId = "gig_id"
        case lineItems = "line_items"
        case subtotalCents = "subtotal_cents"
        case feeCents = "fee_cents"
        case totalCents = "total_cents"
        case currency
        case status
        case dueDate = "due_date"
        case memo
        case createdAt = "created_at"
        case paidAt = "paid_at"
        case business
        case recipient
        case kind
        case payLinkUrl = "pay_link_url"
        case tipCents = "tip_cents"
        case taxCents = "tax_cents"
        case refundedCents = "refunded_cents"
        case tipsOn = "tips_on"
        case paymentId = "payment_id"
        case customerLabel = "customer_label"
        case recipientEmail = "recipient_email"
        case from, state, label
        case wayIn = "way_in"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        businessUserId = try container.decodeIfPresent(String.self, forKey: .businessUserId)
        recipientUserId = try container.decodeIfPresent(String.self, forKey: .recipientUserId)
        gigId = try container.decodeIfPresent(String.self, forKey: .gigId)
        lineItems = (try? container.decodeIfPresent([BusinessInvoiceLineItemDTO].self, forKey: .lineItems)) ?? []
        subtotalCents = (try? container.decodeIfPresent(Int.self, forKey: .subtotalCents)) ?? 0
        feeCents = (try? container.decodeIfPresent(Int.self, forKey: .feeCents)) ?? 0
        totalCents = (try? container.decodeIfPresent(Int.self, forKey: .totalCents)) ?? 0
        currency = try container.decodeIfPresent(String.self, forKey: .currency)
        status = (try? container.decodeIfPresent(String.self, forKey: .status)) ?? "sent"
        dueDate = try container.decodeIfPresent(String.self, forKey: .dueDate)
        memo = try container.decodeIfPresent(String.self, forKey: .memo)
        createdAt = try container.decodeIfPresent(String.self, forKey: .createdAt)
        paidAt = try container.decodeIfPresent(String.self, forKey: .paidAt)
        business = try container.decodeIfPresent(BusinessInvoicePartyDTO.self, forKey: .business)
        recipient = try container.decodeIfPresent(BusinessInvoicePartyDTO.self, forKey: .recipient)
        kind = try? container.decodeIfPresent(String.self, forKey: .kind)
        payLinkUrl = try? container.decodeIfPresent(String.self, forKey: .payLinkUrl)
        tipCents = (try? container.decodeIfPresent(Int.self, forKey: .tipCents)) ?? 0
        taxCents = (try? container.decodeIfPresent(Int.self, forKey: .taxCents)) ?? 0
        refundedCents = (try? container.decodeIfPresent(Int.self, forKey: .refundedCents)) ?? 0
        tipsOn = (try? container.decodeIfPresent(Bool.self, forKey: .tipsOn)) ?? false
        paymentId = try? container.decodeIfPresent(String.self, forKey: .paymentId)
        customerLabel = try? container.decodeIfPresent(String.self, forKey: .customerLabel)
        recipientEmail = try? container.decodeIfPresent(String.self, forKey: .recipientEmail)
        from = try? container.decodeIfPresent(MoneyPartyDTO.self, forKey: .from)
        state = try? container.decodeIfPresent(String.self, forKey: .state)
        label = try? container.decodeIfPresent(String.self, forKey: .label)
        wayIn = try? container.decodeIfPresent(String.self, forKey: .wayIn)
    }

    public init(
        id: String,
        businessUserId: String? = nil,
        recipientUserId: String? = nil,
        gigId: String? = nil,
        lineItems: [BusinessInvoiceLineItemDTO] = [],
        subtotalCents: Int = 0,
        feeCents: Int = 0,
        totalCents: Int = 0,
        currency: String? = "usd",
        status: String = "sent",
        dueDate: String? = nil,
        memo: String? = nil,
        createdAt: String? = nil,
        paidAt: String? = nil,
        business: BusinessInvoicePartyDTO? = nil,
        recipient: BusinessInvoicePartyDTO? = nil,
        kind: String? = nil,
        payLinkUrl: String? = nil,
        tipCents: Int = 0,
        taxCents: Int = 0,
        refundedCents: Int = 0,
        tipsOn: Bool = false,
        paymentId: String? = nil,
        customerLabel: String? = nil,
        recipientEmail: String? = nil,
        from: MoneyPartyDTO? = nil,
        state: String? = nil,
        label: String? = nil,
        wayIn: String? = nil
    ) {
        self.id = id
        self.businessUserId = businessUserId
        self.recipientUserId = recipientUserId
        self.gigId = gigId
        self.lineItems = lineItems
        self.subtotalCents = subtotalCents
        self.feeCents = feeCents
        self.totalCents = totalCents
        self.currency = currency
        self.status = status
        self.dueDate = dueDate
        self.memo = memo
        self.createdAt = createdAt
        self.paidAt = paidAt
        self.business = business
        self.recipient = recipient
        self.kind = kind
        self.payLinkUrl = payLinkUrl
        self.tipCents = tipCents
        self.taxCents = taxCents
        self.refundedCents = refundedCents
        self.tipsOn = tipsOn
        self.paymentId = paymentId
        self.customerLabel = customerLabel
        self.recipientEmail = recipientEmail
        self.from = from
        self.state = state
        self.label = label
        self.wayIn = wayIn
    }
}

/// One entry of the invoice's `line_items` jsonb array
/// (`lineItemsSchema`, `backend/routes/businessMoney.js:364`).
public struct BusinessInvoiceLineItemDTO: Decodable, Sendable, Hashable {
    public let description: String
    /// Unit price in cents.
    public let amountCents: Int
    public let quantity: Int

    private enum CodingKeys: String, CodingKey {
        case description
        case amountCents = "amount_cents"
        case quantity
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        description = (try? container.decodeIfPresent(String.self, forKey: .description)) ?? ""
        amountCents = (try? container.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
        quantity = (try? container.decodeIfPresent(Int.self, forKey: .quantity)) ?? 1
    }

    public init(description: String, amountCents: Int, quantity: Int = 1) {
        self.description = description
        self.amountCents = amountCents
        self.quantity = quantity
    }
}

/// Joined `business:business_user_id(id, name, username, profile_picture_url)`.
public struct BusinessInvoicePartyDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let username: String?
    public let profilePictureUrl: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case name
        case username
        case profilePictureUrl = "profile_picture_url"
    }

    public init(id: String? = nil, name: String? = nil, username: String? = nil, profilePictureUrl: String? = nil) {
        self.id = id
        self.name = name
        self.username = username
        self.profilePictureUrl = profilePictureUrl
    }

    /// Best display name for the billing business.
    public var displayName: String {
        displayName(fallback: "Business")
    }

    /// Best display name with a caller-chosen fallback — the same join is
    /// reused for the *recipient* on the biller-side reads, where "Business"
    /// would be the wrong word.
    public func displayName(fallback: String) -> String {
        let trimmedName = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedName.isEmpty { return trimmedName }
        return MadeUpUsername.chosen(username) ?? fallback
    }
}

/// Body for `POST /api/businesses/invoices/{id}/pay` and `…/quote`.
/// `payment_method_id` is optional — omitted, Stripe's PaymentSheet collects
/// the method. `tip_cents` is one of the server's own tip choices (or a
/// custom tip it priced), and `expected_total_cents` is the total the payer
/// saw: the server refuses with 409 `QUOTE_CHANGED` when it no longer
/// matches. Both stay out of the body for an invoice that takes no tip, so it
/// pays exactly as before.
public struct PayInvoiceRequest: Encodable, Sendable, Hashable {
    public let paymentMethodId: String?
    public let tipCents: Int?
    public let expectedTotalCents: Int?

    private enum CodingKeys: String, CodingKey {
        case paymentMethodId = "payment_method_id"
        case tipCents = "tip_cents"
        case expectedTotalCents = "expected_total_cents"
    }

    public init(paymentMethodId: String? = nil, tipCents: Int? = nil, expectedTotalCents: Int? = nil) {
        self.paymentMethodId = paymentMethodId
        self.tipCents = tipCents
        self.expectedTotalCents = expectedTotalCents
    }
}

/// The server's quote for the payer — route
/// `backend/routes/businessMoney.js:132` (read) and `:166` (`/quote`). Every
/// figure, tip choice and total is the server's.
public struct InvoicePayQuoteDTO: Decodable, Sendable, Hashable {
    /// `subtotal` · `tax` · `tip` · `total`, in order.
    public let lines: [MoneyLineDTO]
    public let subtotalCents: Int
    public let taxCents: Int
    public let tipCents: Int
    public let totalCents: Int
    public let totalText: String
    public let tipsOn: Bool
    public let tipChoices: [TipChoice]
    public let noTip: NoTip?
    public let customTip: CustomTip?
    /// "100% of your tip goes to …".
    public let tipNote: String?
    /// "No fee is added. You pay $160.00." (money loop, step 2): under the total.
    public let noFeeText: String?

    public struct TipChoice: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        /// "18%".
        public let label: String
        public let tipCents: Int
        public let tipText: String
        public let totalCents: Int
        public let totalText: String

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key
            case label
            case tipCents = "tip_cents"
            case tipText = "tip_text"
            case totalCents = "total_cents"
            case totalText = "total_text"
        }
    }

    public struct NoTip: Decodable, Sendable, Hashable {
        public let tipCents: Int
        public let totalCents: Int
        public let totalText: String

        private enum CodingKeys: String, CodingKey {
            case tipCents = "tip_cents"
            case totalCents = "total_cents"
            case totalText = "total_text"
        }
    }

    public struct CustomTip: Decodable, Sendable, Hashable {
        public let minCents: Int
        public let maxCents: Int

        private enum CodingKeys: String, CodingKey {
            case minCents = "min_cents"
            case maxCents = "max_cents"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case lines
        case subtotalCents = "subtotal_cents"
        case taxCents = "tax_cents"
        case tipCents = "tip_cents"
        case totalCents = "total_cents"
        case totalText = "total_text"
        case tipsOn = "tips_on"
        case tipChoices = "tip_choices"
        case noTip = "no_tip"
        case customTip = "custom_tip"
        case tipNote = "tip_note"
        case noFeeText = "no_fee_text"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        lines = try container.decodeIfPresent([MoneyLineDTO].self, forKey: .lines) ?? []
        subtotalCents = try container.decode(Int.self, forKey: .subtotalCents)
        taxCents = try container.decode(Int.self, forKey: .taxCents)
        tipCents = try container.decode(Int.self, forKey: .tipCents)
        totalCents = try container.decode(Int.self, forKey: .totalCents)
        totalText = try container.decode(String.self, forKey: .totalText)
        tipsOn = (try? container.decodeIfPresent(Bool.self, forKey: .tipsOn)) ?? false
        tipChoices = try container.decodeIfPresent([TipChoice].self, forKey: .tipChoices) ?? []
        noTip = try container.decodeIfPresent(NoTip.self, forKey: .noTip)
        customTip = try container.decodeIfPresent(CustomTip.self, forKey: .customTip)
        tipNote = try? container.decodeIfPresent(String.self, forKey: .tipNote)
        noFeeText = try? container.decodeIfPresent(String.self, forKey: .noFeeText)
    }
}

/// `POST /api/businesses/invoices/{id}/quote` → `{ pay }`.
public struct InvoicePayQuoteResponse: Decodable, Sendable, Hashable {
    public let pay: InvoicePayQuoteDTO
}

/// `POST /api/businesses/invoices/{id}/pay` response
/// (`backend/routes/businessMoney.js:182`). Keys are snake_case here — unlike
/// `/api/payments/intent`, which answers camelCase.
public struct PayInvoiceResponse: Decodable, Sendable, Hashable {
    public let clientSecret: String?
    public let paymentIntentId: String?
    public let paymentId: String?
    public let amountCents: Int?
    public let feeCents: Int?

    private enum CodingKeys: String, CodingKey {
        case clientSecret = "client_secret"
        case paymentIntentId = "payment_intent_id"
        case paymentId = "payment_id"
        case amountCents = "amount_cents"
        case feeCents = "fee_cents"
    }

    public init(
        clientSecret: String?,
        paymentIntentId: String? = nil,
        paymentId: String? = nil,
        amountCents: Int? = nil,
        feeCents: Int? = nil
    ) {
        self.clientSecret = clientSecret
        self.paymentIntentId = paymentIntentId
        self.paymentId = paymentId
        self.amountCents = amountCents
        self.feeCents = feeCents
    }

    /// Adapt to the shared PaymentSheet params so `CheckoutCoordinator.present`
    /// can drive the invoice charge with the same plumbing as gigs / listings.
    /// The invoice route returns no customer / ephemeral key — PaymentSheet
    /// still collects a card against the client secret.
    public var sheetParams: PaymentIntentSheetParams {
        PaymentIntentSheetParams(clientSecret: clientSecret, paymentIntentId: paymentIntentId)
    }
}

/// One person a crew can invoice, from
/// `GET /api/businesses/:id/invoice-recipients`, with how the crew knows them.
public struct InvoiceRecipientDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let username: String
    public let profilePictureUrl: String?
    /// `invoiced` · `booked` · `hired` · `messaged` · `connection` · `customer`.
    public let relation: String

    public init(id: String, name: String, username: String, profilePictureUrl: String? = nil, relation: String) {
        self.id = id
        self.name = name
        self.username = username
        self.profilePictureUrl = profilePictureUrl
        self.relation = relation
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case name
        case username
        case profilePictureUrl = "profile_picture_url"
        case relation
    }

    /// The row's second line after the username.
    public var relationLabel: String {
        switch relation {
        case "invoiced": "Invoiced before"
        case "booked": "Booked with you"
        case "hired": "Hired you"
        case "messaged": "Messaged you"
        case "connection": "Your connection"
        case "customer": "Your customer"
        default: ""
        }
    }
}

/// `GET /api/businesses/:id/invoice-recipients` → `{ people }`.
public struct InvoiceRecipientsResponse: Decodable, Sendable, Hashable {
    public let people: [InvoiceRecipientDTO]
}
