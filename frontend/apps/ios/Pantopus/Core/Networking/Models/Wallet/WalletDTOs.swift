//
//  WalletDTOs.swift
//  Pantopus
//
//  DTOs for the read-path wallet endpoints in `backend/routes/wallet.js`.
//  Monetary values are integer cents (the `WalletTransaction.amount` /
//  `Wallet.balance` columns are `bigint`); the view-model formats them into
//  display strings. Field names are preserved verbatim from the route
//  responses via explicit `CodingKeys` (the client does not apply
//  `convertFromSnakeCase`).
//

import Foundation

// MARK: - Balance (GET /api/wallet — backend/routes/wallet.js:55)

/// `GET /api/wallet` envelope.
public struct WalletBalanceResponse: Decodable, Sendable, Hashable {
    public let wallet: Wallet
    /// Money waits here or a paid task is ahead, and there is no bank account yet.
    public var payoutSetup: PayoutSetupDTO?

    private enum CodingKeys: String, CodingKey {
        case wallet
        case payoutSetup = "payout_setup"
    }

    public struct Wallet: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        /// Available balance in integer cents.
        public let balance: Int
        public let currency: String
        public let frozen: Bool
        public let lifetimeWithdrawals: Int?
        public let lifetimeReceived: Int?
        /// Still owed for a payment refunded or disputed after it reached the
        /// wallet; the next earnings pay it, and withdrawals wait until then.
        public var owedCents: Int?
        /// Mail rewards that stay in the wallet until there is a tax ID on the
        /// payout account. Not in `balance`; everything else can be withdrawn.
        public var waitingForTaxIdCents: Int?
        /// Kept for a return until it is refunded.
        public var keptForReturnsCents: Int?

        private enum CodingKeys: String, CodingKey {
            case id
            case balance
            case currency
            case frozen
            case lifetimeWithdrawals = "lifetime_withdrawals"
            case lifetimeReceived = "lifetime_received"
            case owedCents = "owed_cents"
            case waitingForTaxIdCents = "waiting_for_tax_id_cents"
            case keptForReturnsCents = "kept_for_returns_cents"
        }
    }
}

// MARK: - Transactions (GET /api/wallet/transactions — backend/routes/wallet.js:124)

/// `GET /api/wallet/transactions` envelope.
public struct WalletTransactionsResponse: Decodable, Sendable, Hashable {
    public let transactions: [WalletTransactionDTO]
    public let total: Int?
    public let limit: Int?
    public let offset: Int?
    public var withdrawalRecovery: WalletWithdrawalRecoveryDTO?
}

/// Owner-only recovery projection, separate from ordinary activity history.
public struct WalletWithdrawalRecoveryDTO: Decodable, Sendable, Hashable {
    public let amountCents: Int
    public let idempotencyKey: String?
    public let createdAt: String?
    public let retryable: Bool

    public var canRetry: Bool {
        retryable && amountCents >= 100 && idempotencyKey?.range(
            of: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
            options: [.regularExpression, .caseInsensitive]
        ) != nil
    }
}

/// A single `WalletTransaction` row. Only the fields the Recent-activity feed
/// renders are modelled; the decoder ignores the rest (`wallet_id`,
/// `gig_id`, `metadata`, …).
public struct WalletTransactionDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// One of `deposit | withdrawal | gig_income | gig_payment | tip_income |
    /// tip_sent | refund | adjustment | transfer_in | transfer_out |
    /// cancellation_fee`.
    public let type: String
    /// Positive integer cents (the DB enforces `amount > 0`); the sign comes
    /// from `direction`.
    public let amount: Int
    /// `credit | debit` — authoritative, `NOT NULL` with a CHECK constraint on
    /// `WalletTransaction` (backend/database/schema.sql:4526,4541) and returned
    /// by `select('*')` in `walletService.getTransactions`. Optional here only
    /// so an older payload still decodes; callers fall back to the `type`
    /// heuristic when it is absent.
    public let direction: String?
    public let description: String?
    public let currency: String?
    /// One of `completed | pending | failed | reversed`.
    public let status: String
    public var stripeTransferId: String?
    public let counterpartyId: String?
    public let createdAt: String?
    public var paymentId: String?
    /// What was sold (`task | tip | invoice | catalog_order | …`, `unknown`); nil where nothing was, and from a server older than it.
    public var origin: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case type
        case amount
        case direction
        case description
        case currency
        case status
        case stripeTransferId = "stripe_transfer_id"
        case counterpartyId = "counterparty_id"
        case createdAt = "created_at"
        case paymentId = "payment_id"
        case origin
    }

    /// What an income is called, in the web wallet's words (`walletTxLabel`, packages/ui-utils/src/wallet-constants.ts).
    /// Nil for anything else, and for an income from a server that doesn't say what was sold.
    public var incomeLabel: String? {
        if type == "earn_ad_income" { return "Local mail reward" }
        guard type == "gig_income", let origin, !origin.isEmpty else { return nil }
        return switch origin {
        case "task": "Task Income"
        case "tip": "Tip Received"
        case "invoice", "pay_link", "invoice_tip": "Invoice Income"
        case "booking", "booking_deposit", "booking_tip": "Booking Income"
        case "package": "Package Income"
        case "plan_spot", "plan_bill", "plan_tip": "Plan Income"
        case "catalog_order", "catalog_item": "Shop Order Income"
        case "gift_card": "Gift Card Income"
        case "marketplace_order": "Marketplace Sale"
        case "dispatch": "Request Income"
        case "cancellation_fee": "Cancellation Fee"
        case "donation": "Donation"
        case "gift": "Gift"
        // With no payment left to tell by, it keeps the name it always had.
        default: paymentId == nil ? "Task Income" : "Income"
        }
    }
}

// MARK: - Withdraw (POST /api/wallet/withdraw — backend/routes/wallet.js:84)

/// Body for `POST /api/wallet/withdraw`. `amount` is integer cents (min 100).
/// `idempotencyKey` deduplicates double-taps server-side.
public struct WalletWithdrawRequest: Encodable, Sendable, Hashable {
    public let amount: Int
    public let idempotencyKey: String?

    public init(amount: Int, idempotencyKey: String? = nil) {
        self.amount = amount
        self.idempotencyKey = idempotencyKey
    }
}

/// `POST /api/wallet/withdraw` envelope. The new outbound `WalletTransaction`
/// row is returned so the client can optimistically reflect it; we still
/// refresh from the backend (source of truth).
public struct WalletWithdrawResponse: Decodable, Sendable, Hashable {
    public let success: Bool
    public let transaction: WalletTransactionDTO?
    public let message: String?
}

// MARK: - Pending release (GET /api/wallet/pending-release — backend/routes/wallet.js:160)

/// `GET /api/wallet/pending-release` — escrow breakdown. All values are
/// integer cents / counts.
public struct WalletPendingReleaseResponse: Decodable, Sendable, Hashable {
    public let inReviewCents: Int
    public let releasingSoonCents: Int
    public let totalPendingCents: Int
    public let inReviewCount: Int
    public let releasingSoonCount: Int
    /// Income under an open payment dispute; not part of the pending
    /// totals. Older servers omit both.
    public let inDisputeCents: Int?
    public let inDisputeCount: Int?

    private enum CodingKeys: String, CodingKey {
        case inReviewCents = "in_review_cents"
        case releasingSoonCents = "releasing_soon_cents"
        case totalPendingCents = "total_pending_cents"
        case inReviewCount = "in_review_count"
        case releasingSoonCount = "releasing_soon_count"
        case inDisputeCents = "in_dispute_cents"
        case inDisputeCount = "in_dispute_count"
    }
}
