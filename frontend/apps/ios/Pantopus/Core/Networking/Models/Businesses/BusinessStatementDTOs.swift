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

    private enum CodingKeys: String, CodingKey {
        case month
        case addsUp = "adds_up"
        case headline
        case totals
        case byChannel = "by_channel"
        case newFromPantopus = "new_from_pantopus"
        case payouts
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
    }

    public struct Headline: Decodable, Sendable, Hashable {
        public let pantopusCustomers: Int
        public let pantopusNew: Int
        public let pantopusFeeCents: Int
        public let ownFeeCents: Int

        private enum CodingKeys: String, CodingKey {
            case pantopusCustomers = "pantopus_customers"
            case pantopusNew = "pantopus_new"
            case pantopusFeeCents = "pantopus_fee_cents"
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
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            func int(_ key: CodingKeys) -> Int {
                (try? container.decodeIfPresent(Int.self, forKey: key)) ?? 0
            }
            sales = int(.sales)
            customers = int(.customers)
            paidCents = int(.paidCents)
            refundedCents = int(.refundedCents)
            pantopusFeeCents = int(.pantopusFeeCents)
            cardFeeCents = int(.cardFeeCents)
            yoursCents = int(.yoursCents)
            paidOutCents = int(.paidOutCents)
            waitingCents = int(.waitingCents)
            disputedHeldCents = int(.disputedHeldCents)
            taxCents = int(.taxCents)
            tipsCents = int(.tipsCents)
            tipCardFeeCents = int(.tipCardFeeCents)
        }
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

        public var id: String {
            "\(feature)-\(broughtBy)-\(ratePct ?? 0)"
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
}

// MARK: - People you know

/// `GET /api/businesses/:id/customers` → `{ customers, next_cursor, counts }`.
public struct BusinessCustomersResponse: Decodable, Sendable, Hashable {
    public let customers: [BusinessCustomerDTO]
    public let nextCursor: String?
    public let counts: Counts?

    private enum CodingKeys: String, CodingKey {
        case customers
        case nextCursor = "next_cursor"
        case counts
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
public struct BusinessCustomerDTO: Decodable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let firstName: String
    /// `YYYY-MM`.
    public let firstMet: String?
    public let firstFeature: String?
    public let wayIn: String?
    /// `pantopus` · `own`.
    public let broughtBy: String?
    public let paidCount: Int
    public let paidCents: Int
    public let paidText: String?
    public let lastActivity: String?
    public let lastFeature: String?
    /// "last an invoice, Dec 3".
    public let lastText: String?
    public let canInvoice: Bool

    public var id: String {
        userId
    }

    private enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case firstName = "first_name"
        case firstMet = "first_met"
        case firstFeature = "first_feature"
        case wayIn = "way_in"
        case broughtBy = "brought_by"
        case paidCount = "paid_count"
        case paidCents = "paid_cents"
        case paidText = "paid_text"
        case lastActivity = "last_activity"
        case lastFeature = "last_feature"
        case lastText = "last_text"
        case canInvoice = "can_invoice"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        userId = try container.decode(String.self, forKey: .userId)
        firstName = (try? container.decodeIfPresent(String.self, forKey: .firstName)) ?? "Someone"
        firstMet = try? container.decodeIfPresent(String.self, forKey: .firstMet)
        firstFeature = try? container.decodeIfPresent(String.self, forKey: .firstFeature)
        wayIn = try? container.decodeIfPresent(String.self, forKey: .wayIn)
        broughtBy = try? container.decodeIfPresent(String.self, forKey: .broughtBy)
        paidCount = (try? container.decodeIfPresent(Int.self, forKey: .paidCount)) ?? 0
        paidCents = (try? container.decodeIfPresent(Int.self, forKey: .paidCents)) ?? 0
        paidText = try? container.decodeIfPresent(String.self, forKey: .paidText)
        lastActivity = try? container.decodeIfPresent(String.self, forKey: .lastActivity)
        lastFeature = try? container.decodeIfPresent(String.self, forKey: .lastFeature)
        lastText = try? container.decodeIfPresent(String.self, forKey: .lastText)
        canInvoice = (try? container.decodeIfPresent(Bool.self, forKey: .canInvoice)) ?? false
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

    private enum CodingKeys: String, CodingKey {
        case at
        case kind
        case what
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
