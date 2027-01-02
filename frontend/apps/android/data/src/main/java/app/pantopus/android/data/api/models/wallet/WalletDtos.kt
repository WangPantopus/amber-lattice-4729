package app.pantopus.android.data.api.models.wallet

import app.pantopus.android.data.api.models.connect.PayoutSetupDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Read-path DTOs for `backend/routes/wallet.js`. Monetary values are integer
 * cents (`Wallet.balance` / `WalletTransaction.amount` are `bigint`); the
 * view-model formats them into display strings.
 */

// GET /api/wallet — backend/routes/wallet.js:55
@JsonClass(generateAdapter = true)
data class WalletBalanceResponse(
    val wallet: WalletDto,
    /** Money waits here or a paid task is ahead, and there is no bank account yet. */
    @Json(name = "payout_setup") val payoutSetup: PayoutSetupDto? = null,
)

@JsonClass(generateAdapter = true)
data class WalletDto(
    val id: String,
    /** Available balance in integer cents. */
    val balance: Long,
    val currency: String? = null,
    val frozen: Boolean = false,
    @Json(name = "lifetime_withdrawals") val lifetimeWithdrawals: Long? = null,
    @Json(name = "lifetime_received") val lifetimeReceived: Long? = null,
    /** Still owed for a payment refunded or disputed after it reached the wallet; paid from the next earnings. */
    @Json(name = "owed_cents") val owedCents: Long? = null,
    /** Mail rewards that stay until there is a tax ID on the payout account. Not in `balance`; the rest can be withdrawn. */
    @Json(name = "waiting_for_tax_id_cents") val waitingForTaxIdCents: Long? = null,
    /** Earnings kept until a return is refunded. Not in `balance`. */
    @Json(name = "kept_for_returns_cents") val keptForReturnsCents: Long? = null,
)

// GET /api/wallet/transactions — backend/routes/wallet.js:124
@JsonClass(generateAdapter = true)
data class WalletTransactionsResponse(
    val transactions: List<WalletTransactionDto> = emptyList(),
    val total: Int? = null,
    val limit: Int? = null,
    val offset: Int? = null,
    val withdrawalRecovery: WalletWithdrawalRecoveryDto? = null,
)

/** Owner-only recovery projection from the existing transaction read. */
@JsonClass(generateAdapter = true)
data class WalletWithdrawalRecoveryDto(
    val amountCents: Long,
    val idempotencyKey: String? = null,
    val createdAt: String? = null,
    val retryable: Boolean = false,
) {
    val canRetry: Boolean
        get() =
            retryable && amountCents >= 100L &&
                idempotencyKey?.matches(
                    Regex("(?i)[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"),
                ) == true
}

private val INCOME_LABELS =
    mapOf(
        "task" to "Task Income",
        "tip" to "Tip Received",
        "invoice" to "Invoice Income",
        "pay_link" to "Invoice Income",
        "invoice_tip" to "Invoice Income",
        "booking" to "Booking Income",
        "booking_deposit" to "Booking Income",
        "booking_tip" to "Booking Income",
        "package" to "Package Income",
        "plan_spot" to "Plan Income",
        "plan_bill" to "Plan Income",
        "plan_tip" to "Plan Income",
        "catalog_order" to "Shop Order Income",
        "catalog_item" to "Shop Order Income",
        "gift_card" to "Gift Card Income",
        "marketplace_order" to "Marketplace Sale",
        "dispatch" to "Request Income",
        "cancellation_fee" to "Cancellation Fee",
        "donation" to "Donation",
        "gift" to "Gift",
    )

@JsonClass(generateAdapter = true)
data class WalletTransactionDto(
    val id: String,
    /** `deposit | withdrawal | gig_income | gig_payment | tip_income |
     *  tip_sent | refund | adjustment | transfer_in | transfer_out |
     *  cancellation_fee`. */
    val type: String,
    /** Positive integer cents; the sign comes from [direction]. */
    val amount: Long,
    /**
     * `credit | debit` — authoritative. `NOT NULL` with a CHECK constraint on
     * `WalletTransaction` (backend/database/schema.sql:4526,4541) and returned by
     * `select('*')` in `walletService.getTransactions`. Nullable here only so an
     * older payload still decodes; callers fall back to the [type] heuristic.
     */
    val direction: String? = null,
    val description: String? = null,
    val currency: String? = null,
    /** `completed | pending | failed | reversed`. */
    val status: String,
    @Json(name = "stripe_transfer_id") val stripeTransferId: String? = null,
    @Json(name = "counterparty_id") val counterpartyId: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    /**
     * What was sold (`task | tip | invoice | catalog_order | …`, `unknown`); null where nothing was, and from a
     * server older than it.
     */
    val origin: String? = null,
) {
    /**
     * What an income is called, in the web wallet's words (`walletTxLabel`, packages/ui-utils/src/wallet-constants.ts).
     * Null for anything else, and for an income from a server that doesn't say what was sold.
     */
    val incomeLabel: String?
        get() {
            if (type == "earn_ad_income") return "Local mail reward"
            if (type != "gig_income" || origin.isNullOrEmpty()) return null
            // With no payment left to tell by, it keeps the name it always had.
            return INCOME_LABELS[origin] ?: if (paymentId == null) "Task Income" else "Income"
        }
}

// GET /api/wallet/pending-release — backend/routes/wallet.js:160
@JsonClass(generateAdapter = true)
data class WalletPendingReleaseResponse(
    @Json(name = "in_review_cents") val inReviewCents: Long = 0,
    @Json(name = "releasing_soon_cents") val releasingSoonCents: Long = 0,
    @Json(name = "total_pending_cents") val totalPendingCents: Long = 0,
    @Json(name = "in_review_count") val inReviewCount: Int = 0,
    @Json(name = "releasing_soon_count") val releasingSoonCount: Int = 0,
    /** Income under an open payment dispute, not part of the pending totals. Older servers omit it. */
    @Json(name = "in_dispute_cents") val inDisputeCents: Long = 0,
    @Json(name = "in_dispute_count") val inDisputeCount: Int = 0,
)

// POST /api/wallet/withdraw — backend/routes/wallet.js:84 (Block 3C)
@JsonClass(generateAdapter = true)
data class WalletWithdrawRequest(
    /** Amount in integer cents (min 100). */
    val amount: Long,
    val idempotencyKey: String? = null,
)

@JsonClass(generateAdapter = true)
data class WalletWithdrawResponse(
    val success: Boolean = false,
    val transaction: WalletTransactionDto? = null,
    val message: String? = null,
)
