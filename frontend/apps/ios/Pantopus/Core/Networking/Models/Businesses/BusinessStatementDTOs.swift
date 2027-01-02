//
//  BusinessStatementDTOs.swift
//  Pantopus
//
//  Wave A business money: the monthly statement (boards M1/M2) and "People
//  you know" (board M3). Routes in `backend/routes/businessMoney.js`. All
//  amounts are the server's integer cents; the app only formats them.
//

import Foundation

// MARK: - Statement

/// `GET /api/businesses/:id/statement?month=YYYY-MM`.
public struct BusinessStatementDTO: Decodable, Sendable, Hashable {
    /// `YYYY-MM`.
    public let month: String
    public let addsUp: Bool
    public let headline: Headline
    public let totals: Totals
    public let byChannel: [Channel]
    public let newFromPantopus: [NewCustomer]
    public let payouts: [Payout]
    /// What the business paid Pantopus to send mail, in none of the totals. Nil from an older server.
    public let mailSpend: MailSpend?
    /// "Yours" less the month's mail campaigns; may be negative. Nil from an older server.
    public let netAfterMailCents: Int?
    /// What gift cards paid of the month's orders, in none of the totals; nil in a month without any.
    public let giftCardOrders: GiftCardOrders?
    /// Fees that Pantopus corrected in the month, of sales of any month; in "Yours". Empty in a month without one.
    public let feeCorrections: [FeeCorrection]

    private enum CodingKeys: String, CodingKey {
        case month
        case addsUp = "adds_up"
        case headline
        case totals
        case byChannel = "by_channel"
        case newFromPantopus = "new_from_pantopus"
        case payouts
        case mailSpend = "marketing_spend"
        case netAfterMailCents = "net_after_marketing_cents"
        case giftCardOrders = "gift_card_orders"
        case feeCorrections = "fee_corrections"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        month = try container.decode(String.self, forKey: .month)
        addsUp = (try? container.decodeIfPresent(Bool.self, forKey: .addsUp)) ?? true
        headline = try container.decode(Headline.self, forKey: .headline)
        totals = try container.decode(Totals.self, forKey: .totals)
        byChannel = (try? container.decodeIfPresent([Channel].self, forKey: .byChannel)) ?? []
        newFromPantopus = (try? container.decodeIfPresent([NewCustomer].self, forKey: .newFromPantopus)) ?? []
        payouts = (try? container.decodeIfPresent([Payout].self, forKey: .payouts)) ?? []
        mailSpend = container.lenient(MailSpend.self, forKey: .mailSpend)
        netAfterMailCents = container.lenient(Int.self, forKey: .netAfterMailCents)
        giftCardOrders = container.lenient(GiftCardOrders.self, forKey: .giftCardOrders)
        feeCorrections = container.lossyList(FeeCorrection.self, forKey: .feeCorrections)
    }

    public struct Headline: Decodable, Sendable, Hashable {
        public let pantopusCustomers: Int
        public let pantopusNew: Int
        public let pantopusFeeCents: Int
        /// The server's "or $X a customer".
        public let pantopusFeePerCustomerCents: Int?
        public let ownFeeCents: Int

        private enum CodingKeys: String, CodingKey {
            case pantopusCustomers = "pantopus_customers"
            case pantopusNew = "pantopus_new"
            case pantopusFeeCents = "pantopus_fee_cents"
            case pantopusFeePerCustomerCents = "pantopus_fee_per_customer_cents"
            case ownFeeCents = "own_fee_cents"
        }
    }

    public struct Totals: Decodable, Sendable, Hashable {
        public let sales: Int
        public let customers: Int
        public let paidCents: Int
        public let refundedCents: Int
        public let pantopusFeeCents: Int
        public let cardFeeCents: Int
        public let yoursCents: Int
        public let paidOutCents: Int
        public let waitingCents: Int
        public let disputedHeldCents: Int
        public let taxCents: Int
        public let tipsCents: Int
        public let tipCardFeeCents: Int
        /// What came back from corrected fees, in `yoursCents`; nil in a month without one.
        public let feeCorrectedCents: Int?

        private enum CodingKeys: String, CodingKey {
            case sales
            case customers
            case paidCents = "paid_cents"
            case refundedCents = "refunded_cents"
            case pantopusFeeCents = "pantopus_fee_cents"
            case cardFeeCents = "card_fee_cents"
            case yoursCents = "yours_cents"
            case paidOutCents = "paid_out_cents"
            case waitingCents = "waiting_cents"
            case disputedHeldCents = "disputed_held_cents"
            case taxCents = "tax_cents"
            case tipsCents = "tips_cents"
            case tipCardFeeCents = "tip_card_fee_cents"
            case feeCorrectedCents = "fee_corrected_cents"
        }

        // Decoded strictly: a missing figure is an error, never a "$0.00".
    }

    /// One row of "What you sold".
    public struct Channel: Decodable, Sendable, Hashable, Identifiable {
        public let feature: String
        public let label: String
        /// `pantopus` · `own`.
        public let broughtBy: String
        public let ratePct: Double?
        public let sales: Int
        public let netPaidCents: Int
        public let pantopusFeeCents: Int
        public let cardFeeCents: Int
        public let cardFeeIncluded: Bool

        /// A null rate and a 0% rate are different rows.
        public var id: String {
            "\(feature)-\(broughtBy)-\(ratePct.map { "\($0)" } ?? "none")"
        }

        private enum CodingKeys: String, CodingKey {
            case feature
            case label
            case broughtBy = "brought_by"
            case ratePct = "rate_pct"
            case sales
            case netPaidCents = "net_paid_cents"
            case pantopusFeeCents = "pantopus_fee_cents"
            case cardFeeCents = "card_fee_cents"
            case cardFeeIncluded = "card_fee_included"
        }
    }

    /// One of "the N new customers" Pantopus brought.
    public struct NewCustomer: Decodable, Sendable, Hashable {
        public let firstName: String
        public let what: String?
        /// `YYYY-MM-DD`.
        public let on: String?
        public let wayIn: String?
        public let paidCents: Int
        public let feeCents: Int

        private enum CodingKeys: String, CodingKey {
            case firstName = "first_name"
            case what
            case on
            case wayIn = "way_in"
            case paidCents = "paid_cents"
            case feeCents = "fee_cents"
        }
    }

    public struct Payout: Decodable, Sendable, Hashable {
        /// `YYYY-MM-DD`.
        public let sentOn: String
        public let cents: Int
        public let to: String?

        private enum CodingKeys: String, CodingKey {
            case sentOn = "sent_on"
            case cents
            case to
        }
    }

    /// The month's mail campaigns: those whose money moved in it.
    public struct MailSpend: Decodable, Sendable, Hashable {
        public let netCents: Int
        public let campaigns: [Campaign]

        private enum CodingKeys: String, CodingKey {
            case netCents = "net_cents"
            case campaigns
        }

        public struct Campaign: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let name: String
            public let paidCents: Int
            /// Unspent budget sent back to the business's card.
            public let refundedCents: Int
            /// A budget its bank took back; below zero when the bank returned one.
            public let disputedCents: Int
            public let netCents: Int
            /// What the month's reads used, whenever their campaign was paid for.
            public let usedCents: Int
            public let reads: Int

            private enum CodingKeys: String, CodingKey {
                case id = "campaign_id"
                case name
                case paidCents = "paid_cents"
                case refundedCents = "refunded_cents"
                case disputedCents = "disputed_cents"
                case netCents = "net_cents"
                case usedCents = "used_cents"
                case reads
            }
        }
    }
}

// MARK: - People you know

/// `GET /api/businesses/:id/customers` → `{ customers, next_cursor, counts }`, and with Wave F the team's tags in
/// use (most used first) and what the caller may do (`can_view_finance`, `can_edit_notes`).
public struct BusinessCustomersResponse: Decodable, Sendable, Hashable {
    public let customers: [BusinessCustomerDTO]
    public let nextCursor: String?
    public let counts: Counts?
    public let tagsUsed: [String]?
    public let canViewFinance: Bool?
    public let canEditNotes: Bool?

    private enum CodingKeys: String, CodingKey {
        case customers
        case nextCursor = "next_cursor"
        case counts
        case tagsUsed = "tags_used"
        case canViewFinance = "can_view_finance"
        case canEditNotes = "can_edit_notes"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        customers = try container.decode([BusinessCustomerDTO].self, forKey: .customers)
        nextCursor = container.lenient(String.self, forKey: .nextCursor)
        counts = container.lenient(Counts.self, forKey: .counts)
        tagsUsed = container.lenient(LossyList<String>.self, forKey: .tagsUsed)?.items
        canViewFinance = container.lenient(Bool.self, forKey: .canViewFinance)
        canEditNotes = container.lenient(Bool.self, forKey: .canEditNotes)
    }

    public struct Counts: Decodable, Sendable, Hashable {
        public let all: Int
        public let new: Int
        public let pantopus: Int
        public let own: Int
        public let repeated: Int

        private enum CodingKeys: String, CodingKey {
            case all
            case new
            case pantopus
            case own
            case repeated = "repeat"
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            all = (try? container.decodeIfPresent(Int.self, forKey: .all)) ?? 0
            new = (try? container.decodeIfPresent(Int.self, forKey: .new)) ?? 0
            pantopus = (try? container.decodeIfPresent(Int.self, forKey: .pantopus)) ?? 0
            own = (try? container.decodeIfPresent(Int.self, forKey: .own)) ?? 0
            repeated = (try? container.decodeIfPresent(Int.self, forKey: .repeated)) ?? 0
        }
    }
}

/// One person who has paid, booked or joined something with the business:
/// a first name, how they first found it and what they bought — never more.
/// Wave F adds the team's private tags and note; without `finance.view` the
/// server leaves out `paid_cents` and `paid_text` (they read as nil).
public struct BusinessCustomerDTO: Decodable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let firstName: String
    /// `YYYY-MM`.
    public let firstMet: String?
    public let firstFeature: String?
    public let wayIn: String?
    /// The server's words for `way_in` ("the map", "your invoice").
    public let wayText: String?
    /// `pantopus` · `own`.
    public let broughtBy: String?
    public let paidCount: Int
    /// Nil when the caller lacks `finance.view` (never shown as $0).
    public let paidCents: Int?
    public let paidText: String?
    public let lastActivity: String?
    public let lastFeature: String?
    /// "last an invoice, Dec 3".
    public let lastText: String?
    public let canInvoice: Bool
    /// The team's private tags (at most five; Wave F).
    public internal(set) var tags: [String]
    /// The team's private service note (at most 500 characters; Wave F).
    public internal(set) var privateNote: String?
    public internal(set) var noteUpdatedAt: String?

    public var id: String {
        userId
    }

    private enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case firstName = "first_name"
        case firstMet = "first_met"
        case firstFeature = "first_feature"
        case wayIn = "way_in"
        case wayText = "way_text"
        case broughtBy = "brought_by"
        case paidCount = "paid_count"
        case paidCents = "paid_cents"
        case paidText = "paid_text"
        case lastActivity = "last_activity"
        case lastFeature = "last_feature"
        case lastText = "last_text"
        case canInvoice = "can_invoice"
        case tags
        case privateNote = "private_note"
        case noteUpdatedAt = "note_updated_at"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        userId = try container.decode(String.self, forKey: .userId)
        firstName = (try? container.decodeIfPresent(String.self, forKey: .firstName)) ?? "Someone"
        firstMet = try? container.decodeIfPresent(String.self, forKey: .firstMet)
        firstFeature = try? container.decodeIfPresent(String.self, forKey: .firstFeature)
        wayIn = try? container.decodeIfPresent(String.self, forKey: .wayIn)
        wayText = try? container.decodeIfPresent(String.self, forKey: .wayText)
        broughtBy = try? container.decodeIfPresent(String.self, forKey: .broughtBy)
        paidCount = (try? container.decodeIfPresent(Int.self, forKey: .paidCount)) ?? 0
        paidCents = try? container.decodeIfPresent(Int.self, forKey: .paidCents)
        paidText = try? container.decodeIfPresent(String.self, forKey: .paidText)
        lastActivity = try? container.decodeIfPresent(String.self, forKey: .lastActivity)
        lastFeature = try? container.decodeIfPresent(String.self, forKey: .lastFeature)
        lastText = try? container.decodeIfPresent(String.self, forKey: .lastText)
        canInvoice = (try? container.decodeIfPresent(Bool.self, forKey: .canInvoice)) ?? false
        tags = container.lossyList(String.self, forKey: .tags)
        privateNote = (try? container.decodeIfPresent(String.self, forKey: .privateNote)).flatMap { $0?.isEmpty == false ? $0 : nil }
        noteUpdatedAt = try? container.decodeIfPresent(String.self, forKey: .noteUpdatedAt)
    }

    /// A copy with the team's tags and note as just saved.
    public func withMeta(tags: [String], privateNote: String?, noteUpdatedAt: String?) -> BusinessCustomerDTO {
        var copy = self
        copy.tags = tags
        copy.privateNote = privateNote
        copy.noteUpdatedAt = noteUpdatedAt
        return copy
    }
}

/// `PATCH /api/businesses/:id/customers/:userId/meta` (Wave F): the tags and note as saved, read from the answer's
/// `customer` row or its top level. A field the answer doesn't carry is nil, and the app keeps what it sent.
public struct BusinessCustomerMetaResponse: Decodable, Sendable, Hashable {
    public let tags: [String]?
    public let privateNote: String?
    public let hasPrivateNote: Bool
    public let noteUpdatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case customer, tags
        case privateNote = "private_note"
        case noteUpdatedAt = "note_updated_at"
    }

    public init(from decoder: any Decoder) throws {
        let root = try decoder.container(keyedBy: CodingKeys.self)
        let container = (try? root.nestedContainer(keyedBy: CodingKeys.self, forKey: .customer)) ?? root
        tags = container.lenient(LossyList<String>.self, forKey: .tags)?.items
        hasPrivateNote = container.contains(.privateNote)
        privateNote = container.lenient(String.self, forKey: .privateNote)
        noteUpdatedAt = container.lenient(String.self, forKey: .noteUpdatedAt)
    }
}

/// `GET /api/businesses/:id/customers/:userId/history`.
public struct BusinessCustomerHistoryResponse: Decodable, Sendable, Hashable {
    public let customer: BusinessCustomerDTO?
    public let history: [BusinessCustomerHistoryEntryDTO]
}

/// One dealing with the customer; a paid one carries its payment.
public struct BusinessCustomerHistoryEntryDTO: Decodable, Sendable, Hashable {
    public let at: String?
    public let kind: String?
    public let what: String
    public let amountCents: Int
    public let amountText: String?
    public let tipCents: Int?
    public let refundedCents: Int?
    /// `paid` · `refunded` · `open` · a booking status.
    public let status: String?
    public let paymentId: String?
    public let invoiceId: String?
    public let bookingId: String?
    /// A quote (Wave F): its id and the chat it lives in.
    public let quoteId: String?
    public let chatRoomId: String?

    private enum CodingKeys: String, CodingKey {
        case at
        case kind
        case what
        case quoteId = "quote_id"
        case chatRoomId = "chat_room_id"
        case amountCents = "amount_cents"
        case amountText = "amount_text"
        case tipCents = "tip_cents"
        case refundedCents = "refunded_cents"
        case status
        case paymentId = "payment_id"
        case invoiceId = "invoice_id"
        case bookingId = "booking_id"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        at = try? container.decodeIfPresent(String.self, forKey: .at)
        kind = try? container.decodeIfPresent(String.self, forKey: .kind)
        what = (try? container.decodeIfPresent(String.self, forKey: .what)) ?? ""
        amountCents = (try? container.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
        amountText = try? container.decodeIfPresent(String.self, forKey: .amountText)
        tipCents = try? container.decodeIfPresent(Int.self, forKey: .tipCents)
        refundedCents = try? container.decodeIfPresent(Int.self, forKey: .refundedCents)
        status = try? container.decodeIfPresent(String.self, forKey: .status)
        paymentId = try? container.decodeIfPresent(String.self, forKey: .paymentId)
        invoiceId = try? container.decodeIfPresent(String.self, forKey: .invoiceId)
        bookingId = try? container.decodeIfPresent(String.self, forKey: .bookingId)
        quoteId = try? container.decodeIfPresent(String.self, forKey: .quoteId)
        chatRoomId = try? container.decodeIfPresent(String.self, forKey: .chatRoomId)
    }
}

// MARK: - Businesses that know me (Settings → Privacy, board U1)

/// `GET /api/users/me/businesses` → `{ businesses, note }`; 404 while off.
public struct KnownBusinessesResponse: Decodable, Sendable, Hashable {
    public let businesses: [KnownBusinessDTO]
    public let note: String?
}

/// One business that keeps a record of the signed-in person.
public struct KnownBusinessDTO: Decodable, Sendable, Hashable, Identifiable {
    public let businessUserId: String
    public let businessName: String
    public let username: String?
    public let logoUrl: String?
    /// `YYYY-MM`.
    public let firstMet: String?
    public let paidCount: Int
    public let hiddenAt: String?
    /// The first name the business sees.
    public let knowsYouAs: String?

    public var id: String {
        businessUserId
    }

    private enum CodingKeys: String, CodingKey {
        case businessUserId = "business_user_id"
        case businessName = "business_name"
        case username
        case logoUrl = "logo_url"
        case firstMet = "first_met"
        case paidCount = "paid_count"
        case hiddenAt = "hidden_at"
        case knowsYouAs = "knows_you_as"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        businessUserId = try container.decode(String.self, forKey: .businessUserId)
        businessName = (try? container.decodeIfPresent(String.self, forKey: .businessName)) ?? "A business"
        username = try? container.decodeIfPresent(String.self, forKey: .username)
        logoUrl = try? container.decodeIfPresent(String.self, forKey: .logoUrl)
        firstMet = try? container.decodeIfPresent(String.self, forKey: .firstMet)
        paidCount = (try? container.decodeIfPresent(Int.self, forKey: .paidCount)) ?? 0
        hiddenAt = try? container.decodeIfPresent(String.self, forKey: .hiddenAt)
        knowsYouAs = try? container.decodeIfPresent(String.self, forKey: .knowsYouAs)
    }
}

/// `POST /api/users/me/businesses/:businessUserId/hide` → `{ hidden_at, text }`.
public struct HideFromBusinessResponse: Decodable, Sendable, Hashable {
    public let hiddenAt: String?
    public let text: String?

    private enum CodingKeys: String, CodingKey {
        case hiddenAt = "hidden_at"
        case text
    }
}
