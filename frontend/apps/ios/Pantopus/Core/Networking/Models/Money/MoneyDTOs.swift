//
//  MoneyDTOs.swift
//  Pantopus
//
//  The money loop (December 3, 2026): the card an invoice or a person's
//  request draws in a conversation, the "To pay" number, the fee quotes said
//  before money moves, and money between two people. Shapes from the money
//  loop contract (`backend/routes/money.js`, `businessMoney.js`). Every amount
//  and every word about a state is the server's; the app only shows them.
//

import Foundation

// MARK: - The card

/// One side of a card: who asked, or who pays.
public struct MoneyPartyDTO: Codable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let username: String?
    public let profilePictureUrl: String?
    public let isBusiness: Bool

    private enum CodingKeys: String, CodingKey {
        case id, name, username
        case profilePictureUrl = "profile_picture_url"
        case isBusiness = "is_business"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        username = try c.decodeIfPresent(String.self, forKey: .username)
        profilePictureUrl = try c.decodeIfPresent(String.self, forKey: .profilePictureUrl)
        isBusiness = (try? c.decodeIfPresent(Bool.self, forKey: .isBusiness)) ?? false
    }

    public init(id: String?, name: String?, username: String? = nil, profilePictureUrl: String? = nil, isBusiness: Bool = false) {
        self.id = id
        self.name = name
        self.username = username
        self.profilePictureUrl = profilePictureUrl
        self.isBusiness = isBusiness
    }

    /// The name to show; a made-up username is never shown.
    public var displayName: String {
        let trimmed = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return MadeUpUsername.chosen(username) ?? (isBusiness ? "Business" : "Someone")
    }
}

/// What the viewer may do with a card; the server decides, a button shows only when true.
public struct MoneyCardActionsDTO: Codable, Sendable, Hashable {
    public let pay: Bool
    public let decline: Bool
    public let cancel: Bool
    public let refund: Bool

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pay = (try? c.decodeIfPresent(Bool.self, forKey: .pay)) ?? false
        decline = (try? c.decodeIfPresent(Bool.self, forKey: .decline)) ?? false
        cancel = (try? c.decodeIfPresent(Bool.self, forKey: .cancel)) ?? false
        refund = (try? c.decodeIfPresent(Bool.self, forKey: .refund)) ?? false
    }

    public init(pay: Bool = false, decline: Bool = false, cancel: Bool = false, refund: Bool = false) {
        self.pay = pay
        self.decline = decline
        self.cancel = cancel
        self.refund = refund
    }

    private enum CodingKeys: String, CodingKey {
        case pay, decline, cancel, refund
    }
}

/// `money_request` on a chat message (and `card` on the card routes): an
/// invoice or a person's request, read live from the server for the viewer.
public struct MoneyCardDTO: Codable, Sendable, Hashable {
    public let invoiceId: String
    /// `invoice` (a business sent it) · `request` (a person asked) · `payment` (a person paid).
    public let kind: String
    /// `payer`, or the side paid (`payee`; the contract says `sender`).
    public let viewerRole: String
    public let from: MoneyPartyDTO?
    public let to: MoneyPartyDTO?
    public let whatFor: String?
    public let amountCents: Int
    public let amountText: String
    /// `to_pay` · `paid` · `cancelled` · `declined` · `refunded` · `partly_refunded`.
    public let state: String
    /// The server's words for the state, for this viewer ("To pay", "Not paid yet", "Paid" …).
    public let label: String
    public let paidAt: String?
    public let refundedCents: Int
    /// What became of a refund that this person's bank sent back; shown under the amount.
    public let refundNote: String?
    public let actions: MoneyCardActionsDTO
    /// The person paid, on their newest payment, once people have paid them twice and they own no business.
    public let offerBusiness: Bool

    private enum CodingKeys: String, CodingKey {
        case invoiceId = "invoice_id"
        case kind
        case viewerRole = "viewer_role"
        case from, to
        case whatFor = "what_for"
        case amountCents = "amount_cents"
        case amountText = "amount_text"
        case state, label
        case paidAt = "paid_at"
        case refundedCents = "refunded_cents"
        case refundNote = "refund_note"
        case actions
        case offerBusiness = "offer_business"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invoiceId = try c.decode(String.self, forKey: .invoiceId)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "invoice"
        viewerRole = (try? c.decodeIfPresent(String.self, forKey: .viewerRole)) ?? "other"
        from = try? c.decodeIfPresent(MoneyPartyDTO.self, forKey: .from)
        to = try? c.decodeIfPresent(MoneyPartyDTO.self, forKey: .to)
        whatFor = try? c.decodeIfPresent(String.self, forKey: .whatFor)
        amountCents = (try? c.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
        amountText = (try? c.decodeIfPresent(String.self, forKey: .amountText)) ?? ""
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "to_pay"
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? ""
        paidAt = try? c.decodeIfPresent(String.self, forKey: .paidAt)
        refundedCents = (try? c.decodeIfPresent(Int.self, forKey: .refundedCents)) ?? 0
        refundNote = try? c.decodeIfPresent(String.self, forKey: .refundNote)
        actions = (try? c.decodeIfPresent(MoneyCardActionsDTO.self, forKey: .actions)) ?? MoneyCardActionsDTO()
        offerBusiness = (try? c.decodeIfPresent(Bool.self, forKey: .offerBusiness)) ?? false
    }

    public init(
        invoiceId: String,
        kind: String,
        viewerRole: String,
        from: MoneyPartyDTO?,
        to: MoneyPartyDTO?,
        whatFor: String?,
        amountCents: Int,
        amountText: String,
        state: String,
        label: String,
        paidAt: String? = nil,
        refundedCents: Int = 0,
        refundNote: String? = nil,
        actions: MoneyCardActionsDTO = MoneyCardActionsDTO(),
        offerBusiness: Bool = false
    ) {
        self.invoiceId = invoiceId
        self.kind = kind
        self.viewerRole = viewerRole
        self.from = from
        self.to = to
        self.whatFor = whatFor
        self.amountCents = amountCents
        self.amountText = amountText
        self.state = state
        self.label = label
        self.paidAt = paidAt
        self.refundedCents = refundedCents
        self.refundNote = refundNote
        self.actions = actions
        self.offerBusiness = offerBusiness
    }

    public var isPayer: Bool {
        viewerRole == "payer"
    }

    /// The person or business on the other side, for this viewer. `from` sent
    /// the card: the business or the asker (who are paid), or for a "Pay" the
    /// person who paid; `to` is the other one.
    public var otherParty: MoneyPartyDTO? {
        let fromIsPayer = kind == "payment"
        return isPayer == fromIsPayer ? to : from
    }
}

/// `GET /api/money/cards/:invoiceId` and the request actions → `{ card }`.
public struct MoneyCardResponse: Decodable, Sendable, Hashable {
    public let card: MoneyCardDTO
}

/// `GET /api/money/to-pay` → `{ count }`.
public struct ToPayCountResponse: Decodable, Sendable, Hashable {
    public let count: Int
}

// MARK: - Fee quotes

/// The sender's quote: what the customer pays, what Pantopus keeps and why,
/// the card fee, what reaches you and when. Drawn line by line, as sent.
public struct MoneySendQuoteDTO: Decodable, Sendable, Hashable {
    public let bookingId: String?
    public let lines: [MoneyLineDTO]
    public let feeReason: String?
    public let payoutText: String?
    public let payoutsReady: Bool
    public let payoutsText: String?
    public let customerPaysCents: Int
    public let youGetCents: Int

    private enum CodingKeys: String, CodingKey {
        case bookingId = "booking_id"
        case lines
        case feeReason = "fee_reason"
        case payoutText = "payout_text"
        case payoutsReady = "payouts_ready"
        case payoutsText = "payouts_text"
        case customerPaysCents = "customer_pays_cents"
        case youGetCents = "you_get_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bookingId = try c.decodeIfPresent(String.self, forKey: .bookingId)
        lines = (try? c.decodeIfPresent([MoneyLineDTO].self, forKey: .lines)) ?? []
        feeReason = try? c.decodeIfPresent(String.self, forKey: .feeReason)
        payoutText = try? c.decodeIfPresent(String.self, forKey: .payoutText)
        payoutsReady = (try? c.decodeIfPresent(Bool.self, forKey: .payoutsReady)) ?? true
        payoutsText = try? c.decodeIfPresent(String.self, forKey: .payoutsText)
        customerPaysCents = (try? c.decodeIfPresent(Int.self, forKey: .customerPaysCents)) ?? 0
        youGetCents = (try? c.decodeIfPresent(Int.self, forKey: .youGetCents)) ?? 0
    }

    public init(
        lines: [MoneyLineDTO],
        feeReason: String? = nil,
        payoutText: String? = nil,
        payoutsReady: Bool = true,
        payoutsText: String? = nil,
        customerPaysCents: Int = 0,
        youGetCents: Int = 0
    ) {
        bookingId = nil
        self.lines = lines
        self.feeReason = feeReason
        self.payoutText = payoutText
        self.payoutsReady = payoutsReady
        self.payoutsText = payoutsText
        self.customerPaysCents = customerPaysCents
        self.youGetCents = youGetCents
    }
}

/// `{ quote }` from the quote routes.
public struct MoneySendQuoteResponse: Decodable, Sendable, Hashable {
    public let quote: MoneySendQuoteDTO
}

/// `POST /api/businesses/:businessId/invoices/quote` body.
public struct BusinessInvoiceQuoteRequest: Encodable, Sendable, Hashable {
    public let recipientUserId: String?
    public let lineItems: [CreateBusinessInvoiceLineItem]
    public let taxCents: Int?
    /// A booking balance keeps the deposit terms even on a payment link.
    public var payLink = false
    public var bookingId: String?

    private enum CodingKeys: String, CodingKey {
        case recipientUserId = "recipient_user_id"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case payLink = "pay_link"
        case bookingId = "booking_id"
    }
}

/// `POST /api/money/requests/quote` body.
public struct PersonRequestQuoteRequest: Encodable, Sendable, Hashable {
    public let amountCents: Int

    private enum CodingKeys: String, CodingKey {
        case amountCents = "amount_cents"
    }
}

/// The founding banner's words: `fee_rule` on `GET /api/businesses/:id/money`.
public struct BusinessFeeRuleDTO: Decodable, Sendable, Hashable {
    public let text: String?
    public let foundingYear: Bool
    /// What founding gives, for the founding banner of a business that isn't founding yet.
    public let foundingText: String?

    private enum CodingKeys: String, CodingKey {
        case text
        case foundingYear = "founding_year"
        case foundingText = "founding_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try? c.decodeIfPresent(String.self, forKey: .text)
        foundingYear = (try? c.decodeIfPresent(Bool.self, forKey: .foundingYear)) ?? false
        foundingText = try? c.decodeIfPresent(String.self, forKey: .foundingText)
    }
}

// MARK: - Money between two people

/// A refusal the server explains: `{ code, error, setup_path? }`.
public struct MoneyBlockDTO: Decodable, Sendable, Hashable {
    public let code: String?
    public let error: String?
    public let setupPath: String?

    private enum CodingKeys: String, CodingKey {
        case code, error
        case setupPath = "setup_path"
    }
}

/// `GET /api/money/people/:userId`: what this one-to-one chat may offer.
public struct MoneyPeopleDTO: Decodable, Sendable, Hashable {
    public struct Viewer: Decodable, Sendable, Hashable {
        public let payoutsReady: Bool
        public let adultConfirmed: Bool

        private enum CodingKeys: String, CodingKey {
            case payoutsReady = "payouts_ready"
            case adultConfirmed = "adult_confirmed"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            payoutsReady = (try? c.decodeIfPresent(Bool.self, forKey: .payoutsReady)) ?? false
            adultConfirmed = (try? c.decodeIfPresent(Bool.self, forKey: .adultConfirmed)) ?? true
        }
    }

    public struct Other: Decodable, Sendable, Hashable {
        public let id: String?
        public let name: String?
        public let canReceive: Bool

        private enum CodingKeys: String, CodingKey {
            case id, name
            case canReceive = "can_receive"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try? c.decodeIfPresent(String.self, forKey: .id)
            name = try? c.decodeIfPresent(String.self, forKey: .name)
            canReceive = (try? c.decodeIfPresent(Bool.self, forKey: .canReceive)) ?? false
        }
    }

    public struct Limits: Decodable, Sendable, Hashable {
        public let minCents: Int
        public let maxCents: Int
        public let whatForMin: Int
        public let whatForMax: Int

        private enum CodingKeys: String, CodingKey {
            case minCents = "min_cents"
            case maxCents = "max_cents"
            case whatForMin = "what_for_min"
            case whatForMax = "what_for_max"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            minCents = (try? c.decodeIfPresent(Int.self, forKey: .minCents)) ?? 100
            maxCents = (try? c.decodeIfPresent(Int.self, forKey: .maxCents)) ?? 200_000
            whatForMin = (try? c.decodeIfPresent(Int.self, forKey: .whatForMin)) ?? 3
            whatForMax = (try? c.decodeIfPresent(Int.self, forKey: .whatForMax)) ?? 140
        }

        public init(minCents: Int = 100, maxCents: Int = 200_000, whatForMin: Int = 3, whatForMax: Int = 140) {
            self.minCents = minCents
            self.maxCents = maxCents
            self.whatForMin = whatForMin
            self.whatForMax = whatForMax
        }
    }

    public let canRequest: Bool
    public let canPay: Bool
    public let requestBlocked: MoneyBlockDTO?
    public let payBlocked: MoneyBlockDTO?
    public let me: Viewer?
    public let them: Other?
    public let limits: Limits

    private enum CodingKeys: String, CodingKey {
        case canRequest = "can_request"
        case canPay = "can_pay"
        case requestBlocked = "request_blocked"
        case payBlocked = "pay_blocked"
        case me, them, limits
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        canRequest = (try? c.decodeIfPresent(Bool.self, forKey: .canRequest)) ?? false
        canPay = (try? c.decodeIfPresent(Bool.self, forKey: .canPay)) ?? false
        requestBlocked = try? c.decodeIfPresent(MoneyBlockDTO.self, forKey: .requestBlocked)
        payBlocked = try? c.decodeIfPresent(MoneyBlockDTO.self, forKey: .payBlocked)
        me = try? c.decodeIfPresent(Viewer.self, forKey: .me)
        them = try? c.decodeIfPresent(Other.self, forKey: .them)
        limits = (try? c.decodeIfPresent(Limits.self, forKey: .limits)) ?? Limits()
    }

    /// "Request money" shows: allowed, or refused only because my payouts aren't set up.
    public var offersRequest: Bool {
        canRequest || requestBlocked?.code == "PAYOUTS_NOT_READY"
    }

    /// "Pay" shows: allowed, or refused only because they can't take payments yet.
    public var offersPay: Bool {
        canPay || payBlocked?.code == "THEY_CANNOT_RECEIVE"
    }
}

/// `POST /api/money/requests` and `POST /api/money/pay` body.
public struct PersonMoneyRequest: Encodable, Sendable, Hashable {
    public let toUserId: String
    public let amountCents: Int
    public let whatFor: String
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case toUserId = "to_user_id"
        case amountCents = "amount_cents"
        case whatFor = "what_for"
        case clientRequestId = "client_request_id"
    }
}

/// `POST /api/money/requests` → `{ invoice_id, card, room_id }`.
public struct PersonRequestCreatedResponse: Decodable, Sendable, Hashable {
    public let invoiceId: String
    public let card: MoneyCardDTO?

    private enum CodingKeys: String, CodingKey {
        case invoiceId = "invoice_id"
        case card
    }
}

/// `POST /api/money/pay` → the invoice payment sheet plus `invoice_id`.
public struct PersonPayStartResponse: Decodable, Sendable, Hashable {
    public let invoiceId: String
    public let clientSecret: String?
    public let paymentIntentId: String?

    private enum CodingKeys: String, CodingKey {
        case invoiceId = "invoice_id"
        case clientSecret = "client_secret"
        case paymentIntentId = "payment_intent_id"
    }

    public var sheetParams: PaymentIntentSheetParams {
        PaymentIntentSheetParams(clientSecret: clientSecret, paymentIntentId: paymentIntentId)
    }
}

/// `POST /api/money/requests/:id/refund` body.
public struct MoneyRefundRequest: Encodable, Sendable, Hashable {
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case clientRequestId = "client_request_id"
    }
}

// MARK: - A person's request in the invoice reads

public extension BusinessInvoiceDTO {
    /// A person's request for money (not a business's invoice).
    var isPersonRequest: Bool {
        wayIn?.hasPrefix("person_") == true || (kind == "request" && from?.isBusiness != true)
    }

    /// Paid, then refunded in full. The server leaves it `void` and keeps when it was paid.
    var isRefunded: Bool {
        refund == .full
    }

    /// Who asked: the server's `from`, else the joined business (an older server).
    var askerName: String {
        from?.displayName ?? business?.displayName ?? "Business"
    }
}
