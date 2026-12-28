package app.pantopus.android.data.api.models.connect

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * DTOs for the Stripe Connect (Express) payout endpoints in
 * `backend/routes/pays.js` (`/connect/...`). Block 3C reads onboarding /
 * payouts-enabled state to gate withdraw and opens Stripe-hosted Account Link
 * + Express dashboard URLs. Bank / identity / KYC fields are intentionally not
 * modelled — Stripe hosts that UI.
 */

// POST /api/payments/connect/account — backend/routes/pays.js:161
@JsonClass(generateAdapter = true)
data class ConnectCreateAccountRequest(
    val country: String? = null,
    val businessType: String? = null,
)

@JsonClass(generateAdapter = true)
data class ConnectCreateAccountResponse(
    val stripeAccountId: String? = null,
    val account: ConnectAccountDto? = null,
)

/** The slim Connect-account projection the client needs to gate payouts. */
@JsonClass(generateAdapter = true)
data class ConnectAccountDto(
    @Json(name = "stripe_account_id") val stripeAccountId: String? = null,
    @Json(name = "charges_enabled") val chargesEnabled: Boolean = false,
    @Json(name = "payouts_enabled") val payoutsEnabled: Boolean = false,
    @Json(name = "details_submitted") val detailsSubmitted: Boolean = false,
    /**
     * `StripeAccount.created_at` — when the seller first connected. The handler
     * returns the whole row (`stripe/stripeService.js:449`), so this is real
     * data; it dates the "Connected …" row on A14.6 Payments.
     */
    @Json(name = "created_at") val createdAt: String? = null,
)

/**
 * Where somebody's bank account stands, in the server's words (`backend/services/payoutSetup.js`): on the task they were picked
 * for, and in the wallet while money waits there. Nobody else gets it, and nobody who can be paid out.
 */
@JsonClass(generateAdapter = true)
data class PayoutSetupDto(
    /** start, unfinished, more_needed, checking or refused. */
    val state: String,
    val title: String,
    val line: String,
    val button: String? = null,
    /** setup opens Stripe's page, support writes to us. */
    val action: String? = null,
)

// POST /api/payments/payout-setup: Stripe's page for the bank account.
@JsonClass(generateAdapter = true)
data class PayoutSetupRequest(
    @Json(name = "gig_id") val gigId: String? = null,
    /** Where Stripe leads back to: [ConnectOnboardingRequest]. */
    val platform: String = "android",
)

@JsonClass(generateAdapter = true)
data class PayoutSetupLinkResponse(
    val url: String,
)

// GET /api/payments/payout-setup: how things stand now, asked of Stripe itself.
@JsonClass(generateAdapter = true)
data class PayoutSetupStatusResponse(
    val ready: Boolean,
    @Json(name = "payout_setup") val payoutSetup: PayoutSetupDto? = null,
)

// GET /api/payments/connect/account — backend/routes/pays.js:243
@JsonClass(generateAdapter = true)
data class ConnectAccountStatusResponse(
    val account: ConnectAccountDto,
    /** How an unfinished one stands, in the server's words. Null once this person can be paid, and from an older server. */
    @Json(name = "payout_setup") val payoutSetup: PayoutSetupDto? = null,
)

// POST /api/payments/connect/onboarding — backend/routes/pays.js:213

/**
 * Body of every request for Stripe's setup page: opened from an app, Stripe leads back to a page that says to go back to it, since
 * the browser it was opened in may not be signed in.
 */
@JsonClass(generateAdapter = true)
data class ConnectOnboardingRequest(
    val platform: String = "android",
)

@JsonClass(generateAdapter = true)
data class ConnectOnboardingResponse(
    val onboardingUrl: String,
    val expiresAt: Long? = null,
)

// POST /api/payments/connect/dashboard — backend/routes/pays.js:265
@JsonClass(generateAdapter = true)
data class ConnectDashboardResponse(
    val dashboardUrl: String,
)
