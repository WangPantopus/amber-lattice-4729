//
//  BusinessMoneyDTOs.swift
//  Pantopus
//
//  Wave A business money, the business side: the Money hub's switches,
//  pay-links, the counter QR, payments and refunds. Routes live in
//  `backend/routes/businessMoney.js`; the builders are in
//  `BusinessMoneyEndpoints`. Every amount is integer cents plus, where the
//  server sends one, its own `*_text`: the app formats cents and never
//  derives a total, a fee or a refund limit.
//

import Foundation

// MARK: - The hub's switches

/// `GET /api/businesses/:id/money` — what this team member may see and do,
/// and which money features are on for the business.
public struct BusinessMoneyAccessDTO: Decodable, Sendable, Hashable {
    public let canView: Bool
    public let canManage: Bool
    public let canSeeCustomers: Bool
    /// May send quotes in a customer's chat (`quotes.manage`, business Wave C).
    public let canQuote: Bool
    public let switches: BusinessMoneySwitchesDTO
    public let payoutsReady: Bool
    public let verifiedPublished: Bool
    /// The business's counter QR link; nil while pay-links are off.
    public let counterQrUrl: String?
    /// The fee rule in words (money loop): `founding_text` says what founding gives.
    public let feeRule: BusinessFeeRuleDTO?

    private enum CodingKeys: String, CodingKey {
        case feeRule = "fee_rule"
        case canView = "can_view"
        case canManage = "can_manage"
        case canSeeCustomers = "can_see_customers"
        case canQuote = "can_quote"
        case switches
        case payoutsReady = "payouts_ready"
        case verifiedPublished = "verified_published"
        case counterQrUrl = "counter_qr_url"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        canView = (try? container.decodeIfPresent(Bool.self, forKey: .canView)) ?? false
        canManage = (try? container.decodeIfPresent(Bool.self, forKey: .canManage)) ?? false
        canSeeCustomers = (try? container.decodeIfPresent(Bool.self, forKey: .canSeeCustomers)) ?? false
        canQuote = (try? container.decodeIfPresent(Bool.self, forKey: .canQuote)) ?? false
        switches = (try? container.decodeIfPresent(BusinessMoneySwitchesDTO.self, forKey: .switches))
            ?? BusinessMoneySwitchesDTO()
        payoutsReady = (try? container.decodeIfPresent(Bool.self, forKey: .payoutsReady)) ?? false
        verifiedPublished = (try? container.decodeIfPresent(Bool.self, forKey: .verifiedPublished)) ?? false
        counterQrUrl = try? container.decodeIfPresent(String.self, forKey: .counterQrUrl)
        feeRule = try? container.decodeIfPresent(BusinessFeeRuleDTO.self, forKey: .feeRule)
    }

    public init(
        canView: Bool,
        canManage: Bool,
        canSeeCustomers: Bool = false,
        switches: BusinessMoneySwitchesDTO = .init(),
        payoutsReady: Bool = true,
        verifiedPublished: Bool = true,
        counterQrUrl: String? = nil
    ) {
        self.canView = canView
        self.canManage = canManage
        self.canSeeCustomers = canSeeCustomers
        canQuote = false
        self.switches = switches
        self.payoutsReady = payoutsReady
        self.verifiedPublished = verifiedPublished
        self.counterQrUrl = counterQrUrl
        feeRule = nil
    }
}

public extension BusinessMoneyAccessDTO {
    /// The web's `moneyHubOn`: this member may view the money, and at least
    /// one money switch is on. Off, the apps are as they were before Wave A.
    var hubIsOn: Bool {
        canView && (switches.payLinks || switches.invoiceTips || switches.invoiceRefunds || switches.statement)
    }

    /// A payment's detail (and its refund) can be read while the statement or
    /// the refunds switch is on; the server answers 404 otherwise.
    var paymentsReadable: Bool {
        switches.statement || switches.invoiceRefunds
    }
}

/// The business's four money switches.
public struct BusinessMoneySwitchesDTO: Decodable, Sendable, Hashable {
    public let payLinks: Bool
    public let invoiceTips: Bool
    public let invoiceRefunds: Bool
    public let statement: Bool

    private enum CodingKeys: String, CodingKey {
        case payLinks = "pay_links"
        case invoiceTips = "invoice_tips"
        case invoiceRefunds = "invoice_refunds"
        case statement
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        payLinks = (try? container.decodeIfPresent(Bool.self, forKey: .payLinks)) ?? false
        invoiceTips = (try? container.decodeIfPresent(Bool.self, forKey: .invoiceTips)) ?? false
        invoiceRefunds = (try? container.decodeIfPresent(Bool.self, forKey: .invoiceRefunds)) ?? false
        statement = (try? container.decodeIfPresent(Bool.self, forKey: .statement)) ?? false
    }

    public init(payLinks: Bool = false, invoiceTips: Bool = false, invoiceRefunds: Bool = false, statement: Bool = false) {
        self.payLinks = payLinks
        self.invoiceTips = invoiceTips
        self.invoiceRefunds = invoiceRefunds
        self.statement = statement
    }
}

// MARK: - Pay-links and the counter QR

/// Body for `POST /api/businesses/:id/pay-links`. The server totals the
/// line items; the total (subtotal + tax) must be $1.00–$10,000.00.
public struct CreatePayLinkRequest: Encodable, Sendable, Hashable {
    public let lineItems: [CreateBusinessInvoiceLineItem]
    public let taxCents: Int?
    public let tipsOn: Bool?
    public let memo: String?
    /// `YYYY-MM-DD`.
    public let dueDate: String?
    /// The staff's own note of who it is for; never shown publicly.
    public let customerLabel: String?
    /// Emailed once when present.
    public let recipientEmail: String?
    /// Kept across retries of one draft.
    public var clientRequestId: String?
    /// The booking this link is the bill of, so nobody is asked to pay it twice.
    public var bookingId: String?

    private enum CodingKeys: String, CodingKey {
        case bookingId = "booking_id"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case tipsOn = "tips_on"
        case memo
        case dueDate = "due_date"
        case customerLabel = "customer_label"
        case recipientEmail = "recipient_email"
        case clientRequestId = "client_request_id"
    }

    public init(
        lineItems: [CreateBusinessInvoiceLineItem],
        taxCents: Int? = nil,
        tipsOn: Bool? = nil,
        memo: String? = nil,
        dueDate: String? = nil,
        customerLabel: String? = nil,
        recipientEmail: String? = nil,
        clientRequestId: String? = nil
    ) {
        self.lineItems = lineItems
        self.taxCents = taxCents
        self.tipsOn = tipsOn
        self.memo = memo
        self.dueDate = dueDate
        self.customerLabel = customerLabel
        self.recipientEmail = recipientEmail
        self.clientRequestId = clientRequestId
    }
}

/// 201 `{ invoice, email }` from `POST …/pay-links`.
public struct CreatePayLinkResponse: Decodable, Sendable, Hashable {
    public let invoice: BusinessInvoiceDTO
    public let email: PayLinkEmailDTO?
}

/// Whether the pay-link went out by email; `text` says why not.
public struct PayLinkEmailDTO: Decodable, Sendable, Hashable {
    public let sent: Bool
    /// `opted_out` · `too_many` · `email_unavailable`.
    public let reason: String?
    public let text: String?

    public init(sent: Bool, reason: String? = nil, text: String? = nil) {
        self.sent = sent
        self.reason = reason
        self.text = text
    }
}

/// `GET`/`PATCH /api/businesses/:id/counter-qr`. The PATCH answers the same
/// shape, or only `{ tips_on }` when the business has no username yet
/// (`url` is then nil and the caller reads the counter QR again).
public struct CounterQRDTO: Decodable, Sendable, Hashable {
    public let url: String?
    public let tipsOn: Bool
    public let tipsAvailable: Bool
    public let ready: Bool
    public let notReadyText: String?

    private enum CodingKeys: String, CodingKey {
        case url
        case tipsOn = "tips_on"
        case tipsAvailable = "tips_available"
        case ready
        case notReadyText = "not_ready_text"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        url = try container.decodeIfPresent(String.self, forKey: .url)
        tipsOn = try container.decode(Bool.self, forKey: .tipsOn)
        tipsAvailable = try container.decodeIfPresent(Bool.self, forKey: .tipsAvailable) ?? false
        ready = try container.decodeIfPresent(Bool.self, forKey: .ready) ?? false
        notReadyText = try container.decodeIfPresent(String.self, forKey: .notReadyText)
    }

    public init(url: String?, tipsOn: Bool, tipsAvailable: Bool, ready: Bool, notReadyText: String? = nil) {
        self.url = url
        self.tipsOn = tipsOn
        self.tipsAvailable = tipsAvailable
        self.ready = ready
        self.notReadyText = notReadyText
    }
}

/// Body for `PATCH /api/businesses/:id/counter-qr`.
public struct CounterQRUpdateRequest: Encodable, Sendable, Hashable {
    public let tipsOn: Bool

    private enum CodingKeys: String, CodingKey {
        case tipsOn = "tips_on"
    }

    public init(tipsOn: Bool) {
        self.tipsOn = tipsOn
    }
}

// MARK: - Payments

/// `GET /api/businesses/:id/payments` → `{ payments, next_before }`.
public struct BusinessPaymentsResponse: Decodable, Sendable, Hashable {
    public let payments: [BusinessPaymentSummaryDTO]
    /// Pass back as `before` for the next page; nil on the last one.
    public let nextBefore: String?

    private enum CodingKeys: String, CodingKey {
        case payments
        case nextBefore = "next_before"
    }
}

/// One payment the business took, as the list shows it.
public struct BusinessPaymentSummaryDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// `invoice` · `pay_link` · `counter_qr` · `booking` · `package` …
    public let kind: String
    public let kindText: String?
    public let customer: Customer?
    /// `pantopus` · `own`.
    public let broughtBy: String?
    public let paidCents: Int
    public let paidText: String?
    public let tipCents: Int
    public let refundedCents: Int
    public let yoursCents: Int
    public let yoursText: String?
    public let paymentStatus: String?
    /// `paid_out` · `on_its_way` · `disputed` · `refunded`.
    public let payout: String?
    public let capturedAt: String?
    public let invoiceId: String?
    public let bookingId: String?

    public struct Customer: Decodable, Sendable, Hashable {
        public let userId: String?
        /// "Dana L." — never more than a first name and an initial.
        public let name: String?

        private enum CodingKeys: String, CodingKey {
            case userId = "user_id"
            case name
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case kind
        case kindText = "kind_text"
        case customer
        case broughtBy = "brought_by"
        case paidCents = "paid_cents"
        case paidText = "paid_text"
        case tipCents = "tip_cents"
        case refundedCents = "refunded_cents"
        case yoursCents = "yours_cents"
        case yoursText = "yours_text"
        case paymentStatus = "payment_status"
        case payout
        case capturedAt = "captured_at"
        case invoiceId = "invoice_id"
        case bookingId = "booking_id"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = (try? container.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        kindText = try? container.decodeIfPresent(String.self, forKey: .kindText)
        customer = try? container.decodeIfPresent(Customer.self, forKey: .customer)
        broughtBy = try? container.decodeIfPresent(String.self, forKey: .broughtBy)
        paidCents = try container.decode(Int.self, forKey: .paidCents)
        paidText = try? container.decodeIfPresent(String.self, forKey: .paidText)
        tipCents = try container.decode(Int.self, forKey: .tipCents)
        refundedCents = try container.decode(Int.self, forKey: .refundedCents)
        yoursCents = try container.decode(Int.self, forKey: .yoursCents)
        yoursText = try? container.decodeIfPresent(String.self, forKey: .yoursText)
        paymentStatus = try? container.decodeIfPresent(String.self, forKey: .paymentStatus)
        payout = try? container.decodeIfPresent(String.self, forKey: .payout)
        capturedAt = try? container.decodeIfPresent(String.self, forKey: .capturedAt)
        invoiceId = try? container.decodeIfPresent(String.self, forKey: .invoiceId)
        bookingId = try? container.decodeIfPresent(String.self, forKey: .bookingId)
    }
}

/// One line of a payment's breakdown, drawn in the server's order. Negative
/// cents are deductions.
public struct MoneyLineDTO: Decodable, Sendable, Hashable, Identifiable {
    /// `subtotal` · `tax` · `tip` · `paid` · `refunded` · `pantopus_fee` · `card_fee` · `yours` · `total`.
    public let key: String
    public let label: String
    public let cents: Int
    public let text: String

    public var id: String {
        key
    }

    public init(key: String, label: String, cents: Int, text: String) {
        self.key = key
        self.label = label
        self.cents = cents
        self.text = text
    }
}

/// `GET /api/businesses/:id/payments/:paymentId` → `{ payment }`.
public struct BusinessPaymentDetailResponse: Decodable, Sendable, Hashable {
    public let payment: BusinessPaymentDetailDTO
}

/// The summary plus the breakdown, the payout and what can be refunded.
public struct BusinessPaymentDetailDTO: Decodable, Sendable, Hashable, Identifiable {
    public let summary: BusinessPaymentSummaryDTO
    public let lines: [MoneyLineDTO]
    public let payoutText: String?
    public let methodText: String?
    public let receiptMailId: String?
    public let tipNote: String?
    public let refundable: BusinessRefundableDTO?
    /// "This was already my customer": nil where there is nothing to ask and nothing was asked.
    public let feeQuestion: BusinessFeeQuestionDTO?

    public var id: String {
        summary.id
    }

    private enum CodingKeys: String, CodingKey {
        case lines
        case payoutText = "payout_text"
        case methodText = "method_text"
        case receiptMailId = "receipt_mail_id"
        case tipNote = "tip_note"
        case refundable
        case feeQuestion = "fee_question"
    }

    public init(from decoder: any Decoder) throws {
        summary = try BusinessPaymentSummaryDTO(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        lines = try container.decodeIfPresent([MoneyLineDTO].self, forKey: .lines) ?? []
        payoutText = try? container.decodeIfPresent(String.self, forKey: .payoutText)
        methodText = try? container.decodeIfPresent(String.self, forKey: .methodText)
        receiptMailId = try? container.decodeIfPresent(String.self, forKey: .receiptMailId)
        tipNote = try? container.decodeIfPresent(String.self, forKey: .tipNote)
        refundable = try container.decodeIfPresent(BusinessRefundableDTO.self, forKey: .refundable)
        feeQuestion = container.lenient(BusinessFeeQuestionDTO.self, forKey: .feeQuestion)
    }
}

/// What the server lets the business refund. The limits are the server's.
public struct BusinessRefundableDTO: Decodable, Sendable, Hashable {
    public let canRefund: Bool
    public let canPartial: Bool
    public let fullAllowed: Bool
    public let leftCents: Int
    public let tipCents: Int
    public let maxPartialCents: Int
    public let closedReason: String?
    /// Why a refund can't be made here any more (e.g. after payout).
    public let closedText: String?
    /// A package's sessions: a refund takes back unused ones.
    public let package: Package?

    public struct Package: Decodable, Sendable, Hashable {
        public let total: Int
        public let remaining: Int
        public let used: Int
    }

    private enum CodingKeys: String, CodingKey {
        case canRefund = "can_refund"
        case canPartial = "can_partial"
        case fullAllowed = "full_allowed"
        case leftCents = "left_cents"
        case tipCents = "tip_cents"
        case maxPartialCents = "max_partial_cents"
        case closedReason = "closed_reason"
        case closedText = "closed_text"
        case package
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        canRefund = (try? container.decodeIfPresent(Bool.self, forKey: .canRefund)) ?? false
        canPartial = (try? container.decodeIfPresent(Bool.self, forKey: .canPartial)) ?? false
        fullAllowed = (try? container.decodeIfPresent(Bool.self, forKey: .fullAllowed)) ?? false
        leftCents = try container.decode(Int.self, forKey: .leftCents)
        tipCents = try container.decode(Int.self, forKey: .tipCents)
        maxPartialCents = try container.decode(Int.self, forKey: .maxPartialCents)
        closedReason = try? container.decodeIfPresent(String.self, forKey: .closedReason)
        closedText = try? container.decodeIfPresent(String.self, forKey: .closedText)
        package = try? container.decodeIfPresent(Package.self, forKey: .package)
    }
}

/// Body for `POST …/payments/:paymentId/refund`. `amountCents` nil refunds
/// all that is left (sent as an explicit `null`). `expectedRefundedCents` is
/// what the screen showed as already refunded: the server answers 409
/// `REFUND_STATE_CHANGED` when that is stale.
public struct BusinessRefundRequest: Encodable, Sendable, Hashable {
    public let amountCents: Int?
    public let reason: String?
    public let note: String?
    public let expectedRefundedCents: Int?
    /// One per refund attempt, reused on a retry: a retry is the same refund.
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
        case reason
        case note
        case expectedRefundedCents = "expected_refunded_cents"
        case clientRequestId = "client_request_id"
    }

    public init(
        amountCents: Int?,
        reason: String? = nil,
        note: String? = nil,
        expectedRefundedCents: Int? = nil,
        clientRequestId: String
    ) {
        self.amountCents = amountCents
        self.reason = reason
        self.note = note
        self.expectedRefundedCents = expectedRefundedCents
        self.clientRequestId = clientRequestId
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(amountCents, forKey: .amountCents)
        try container.encodeIfPresent(reason, forKey: .reason)
        try container.encodeIfPresent(note, forKey: .note)
        try container.encodeIfPresent(expectedRefundedCents, forKey: .expectedRefundedCents)
        try container.encode(clientRequestId, forKey: .clientRequestId)
    }
}

/// `{ refund, payment }` — the payment comes back with its new breakdown.
public struct BusinessRefundResponse: Decodable, Sendable, Hashable {
    public let payment: BusinessPaymentDetailDTO
}
