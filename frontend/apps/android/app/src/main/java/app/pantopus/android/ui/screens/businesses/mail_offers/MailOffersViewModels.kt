@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.CouponRedeemedDto
import app.pantopus.android.data.api.models.mailoffers.CouponScanRequest
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.ScannedCouponDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID
import javax.inject.Inject

private const val BUSINESS_ID_KEY = "businessId"

/**
 * Whether the business home shows Wave E's two ways in ("Mail & Offers" and "Scan coupon"): only while
 * `business_mail_campaigns` is on for the signed-in person. Off (or unread), the home is exactly as it was.
 */
@HiltViewModel
class MailOffersEntryViewModel
    @Inject
    constructor(
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val _on = MutableStateFlow(false)
        val on: StateFlow<Boolean> = _on.asStateFlow()

        fun refresh() {
            viewModelScope.launch { offers.campaignsOn()?.let { _on.value = it } }
        }
    }

// ---- the campaign list ----

sealed interface MailOffersUiState {
    data object Loading : MailOffersUiState

    data class Loaded(
        val campaigns: List<MailCampaignDto>,
    ) : MailOffersUiState

    data object Empty : MailOffersUiState

    data class Error(
        val message: String,
    ) : MailOffersUiState
}

/** "Mail & Offers": the business's campaigns, newest first (`GET …/mail-campaigns`). */
@HiltViewModel
class MailOffersViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<MailOffersUiState>(MailOffersUiState.Loading)
        val state: StateFlow<MailOffersUiState> = _state.asStateFlow()

        fun load() {
            if (_state.value is MailOffersUiState.Error) _state.value = MailOffersUiState.Loading
            viewModelScope.launch {
                _state.value =
                    when (val result = offers.campaigns(businessId)) {
                        is NetworkResult.Success ->
                            if (result.data.isEmpty()) MailOffersUiState.Empty else MailOffersUiState.Loaded(result.data)
                        is NetworkResult.Failure ->
                            MailOffersUiState.Error(mailOffersMessage(result.error, "Couldn't load your mail campaigns."))
                    }
            }
        }
    }

// ---- one campaign's numbers ----

sealed interface CampaignDashboardUiState {
    data object Loading : CampaignDashboardUiState

    data class Loaded(
        val metrics: CampaignMetricsDto,
        /** `pause`, `resume` or `end` while it is being asked. */
        val working: String? = null,
    ) : CampaignDashboardUiState

    data class Error(
        val message: String,
    ) : CampaignDashboardUiState
}

/** A campaign's page: the budget, its status and controls, the funnel and the paper comparison (`GET …/metrics`). */
@HiltViewModel
class CampaignDashboardViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()
        private val campaignId: String = savedStateHandle.get<String>(CAMPAIGN_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<CampaignDashboardUiState>(CampaignDashboardUiState.Loading)
        val state: StateFlow<CampaignDashboardUiState> = _state.asStateFlow()

        private val _notice = MutableSharedFlow<Pair<String, Boolean>>(extraBufferCapacity = 2)

        /** A sentence for the toast, and whether it is a failure. */
        val notice: SharedFlow<Pair<String, Boolean>> = _notice.asSharedFlow()

        fun load() {
            if (_state.value !is CampaignDashboardUiState.Loaded) _state.value = CampaignDashboardUiState.Loading
            viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val result = offers.metrics(businessId, campaignId)) {
                is NetworkResult.Success -> _state.value = CampaignDashboardUiState.Loaded(result.data)
                is NetworkResult.Failure ->
                    if (_state.value !is CampaignDashboardUiState.Loaded) {
                        _state.value = CampaignDashboardUiState.Error(mailOffersMessage(result.error, "Couldn't load this campaign."))
                    }
            }
        }

        private val _checkout = MutableSharedFlow<CampaignFundingSheetDto>(extraBufferCapacity = 1)

        /** Stripe's payment sheet for a campaign that was saved but not paid yet. */
        val checkout: SharedFlow<CampaignFundingSheetDto> = _checkout.asSharedFlow()

        /** One id per page, so asking again returns the same payment sheet. */
        private val fundRequestId: String = UUID.randomUUID().toString().replace("-", "")

        /** "Pay and schedule" on a campaign that is still a draft or waiting for its payment. */
        fun fund() {
            val shown = _state.value as? CampaignDashboardUiState.Loaded ?: return
            if (shown.working != null) return
            _state.value = shown.copy(working = FUND)
            viewModelScope.launch {
                when (val result = offers.fund(businessId, campaignId, fundRequestId)) {
                    is NetworkResult.Success ->
                        if (result.data.clientSecret.isNullOrBlank()) {
                            endFunding("Couldn't start the checkout. Please try again.", failed = true)
                        } else {
                            _checkout.emit(result.data)
                        }
                    is NetworkResult.Failure ->
                        endFunding(mailOffersMessage(result.error, "Couldn't start the checkout. Please try again."), failed = true)
                }
            }
        }

        /** Stripe's sheet closed. The server, asking Stripe, says whether the budget was paid. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            viewModelScope.launch {
                when (outcome) {
                    CheckoutOutcome.Canceled -> endFunding("Checkout closed. Nothing was charged.", failed = false)
                    is CheckoutOutcome.Declined ->
                        endFunding(outcome.message ?: "That payment didn't go through. Nothing was charged.", failed = true)
                    CheckoutOutcome.Paid ->
                        when (val result = offers.confirmFunding(businessId, campaignId)) {
                            is NetworkResult.Success ->
                                when {
                                    result.data.review == "rejected" ->
                                        endFunding(
                                            "This mailer didn't pass our content check. Your budget was refunded in full.",
                                            failed = true,
                                        )
                                    result.data.funding == "funded" -> endFunding("Funded and scheduled.", failed = false)
                                    result.data.funding == "processing" ->
                                        endFunding("Your bank payment is processing. It's scheduled once it clears.", failed = false)
                                    else -> endFunding("That payment didn't complete. Nothing was charged.", failed = true)
                                }
                            is NetworkResult.Failure ->
                                endFunding(
                                    mailOffersMessage(result.error, "Couldn't confirm the payment. Refresh to check it."),
                                    failed = true,
                                )
                        }
                }
            }
        }

        private suspend fun endFunding(
            message: String,
            failed: Boolean,
        ) {
            _notice.emit(message to failed)
            read()
            _state.update { if (it is CampaignDashboardUiState.Loaded) it.copy(working = null) else it }
        }

        /** [action]: `pause`, `resume` or `end`. */
        fun act(action: String) {
            val shown = _state.value as? CampaignDashboardUiState.Loaded ?: return
            if (shown.working != null) return
            _state.value = shown.copy(working = action)
            viewModelScope.launch {
                when (val result = offers.lifecycle(businessId, campaignId, action)) {
                    is NetworkResult.Success -> {
                        val refund = result.data.refund
                        _notice.emit(
                            when {
                                action == "pause" -> "Paused. No new reads are billed."
                                action == "resume" -> "Running again."
                                refund != null ->
                                    "Ended. About ${refund.estimatedText} goes back to your card" +
                                        (MoneyText.dayLabel(refund.after)?.let { " after $it." } ?: " in about two days.")
                                else -> "Ended."
                            } to false,
                        )
                    }
                    is NetworkResult.Failure -> _notice.emit(mailOffersMessage(result.error, "Couldn't do that. Please try again.") to true)
                }
                read()
                _state.update { if (it is CampaignDashboardUiState.Loaded) it.copy(working = null) else it }
            }
        }

        companion object {
            const val CAMPAIGN_ID_KEY = "campaignId"
            const val FUND = "fund"

            /** Saved but never paid: the page offers to pay now. */
            val UNPAID = setOf("draft", "funding_pending")
        }
    }

// ---- the staff scanner ----

/** What the scan sheet shows. */
sealed interface ScanCouponUiState {
    /** The camera and the typed code. [error]: why the last code wasn't a coupon. */
    data class Entry(
        val code: String = "",
        val checking: Boolean = false,
        val error: String? = null,
    ) : ScanCouponUiState

    /** A valid coupon, before it is used up: the offer, the optional receipt subtotal, Redeem. */
    data class Confirm(
        val coupon: ScannedCouponDto,
        val subtotal: String = "",
        val pricing: Boolean = false,
        val redeeming: Boolean = false,
        val error: String? = null,
    ) : ScanCouponUiState

    data class Redeemed(
        val result: CouponRedeemedDto,
    ) : ScanCouponUiState

    /** Already used ([amber]) or expired, cancelled, held by a checkout, online only. */
    data class Refused(
        val headline: String,
        val body: String,
        val amber: Boolean,
    ) : ScanCouponUiState
}

/**
 * Wave E: "Scan coupon" for a business's staff (`POST …/coupons/verify-qr`, then `…/redeem`). A scan or a typed code is
 * only looked up first; the coupon is used up when the person at the counter presses Redeem, once.
 */
@HiltViewModel
class ScanCouponViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<ScanCouponUiState>(ScanCouponUiState.Entry())
        val state: StateFlow<ScanCouponUiState> = _state.asStateFlow()

        /** What was scanned or typed, kept to send again with Redeem. */
        private var scanned: CouponScanRequest? = null

        /** When each Redeem of this coupon that got no answer was being tried: one may have gone through all the same. */
        private val unheard = mutableListOf<ClosedRange<Instant>>()

        private var lastScan: String? = null
        private var lastScanAt = 0L

        fun reset() {
            scanned = null
            _state.value = ScanCouponUiState.Entry()
        }

        fun setCode(text: String) {
            _state.update { if (it is ScanCouponUiState.Entry) it.copy(code = text.uppercase().take(CODE_MAX), error = null) else it }
        }

        /** The camera read a QR. Anything that isn't a Pantopus coupon is said plainly and the camera keeps looking. */
        fun onScanned(payload: String) {
            val entry = _state.value as? ScanCouponUiState.Entry ?: return
            if (entry.checking) return
            // A code that was just refused stays in front of the camera: it isn't asked about again on every frame.
            val now = System.currentTimeMillis()
            if (payload == lastScan && now - lastScanAt < RESCAN_AFTER_MS) return
            lastScan = payload
            lastScanAt = now
            verify(CouponScanRequest(qrPayload = payload))
        }

        fun submitCode() {
            val entry = _state.value as? ScanCouponUiState.Entry ?: return
            if (entry.checking) return
            val code = entry.code.trim()
            if (code.length < CODE_MIN) {
                _state.value = entry.copy(error = "Type the code under the customer's QR, like BO-7K9M-2P4X.")
                return
            }
            verify(CouponScanRequest(code = code))
        }

        private fun verify(request: CouponScanRequest) {
            _state.update { if (it is ScanCouponUiState.Entry) it.copy(checking = true, error = null) else it }
            viewModelScope.launch {
                when (val result = offers.verifyCoupon(businessId, request)) {
                    is NetworkResult.Success -> {
                        scanned = request
                        unheard.clear()
                        _state.value = shown(result.data)
                    }
                    is NetworkResult.Failure ->
                        _state.update {
                            (it as? ScanCouponUiState.Entry ?: ScanCouponUiState.Entry()).copy(
                                checking = false,
                                error = scanMessage(result.error),
                            )
                        }
                }
            }
        }

        private fun shown(coupon: ScannedCouponDto): ScanCouponUiState =
            when (coupon.state) {
                "valid" -> ScanCouponUiState.Confirm(coupon)
                "redeemed" ->
                    ScanCouponUiState.Refused(
                        headline = "Already redeemed",
                        body =
                            usedWhen(coupon.redeemedAt)?.let { "This coupon was used $it. It can't be used again." }
                                ?: "This coupon has been used. It can't be used again.",
                        amber = true,
                    )
                "expired" -> ScanCouponUiState.Refused("Expired", "This offer has ended.", amber = false)
                "in_checkout" ->
                    ScanCouponUiState.Refused(
                        "In a checkout",
                        "The customer is using this coupon on a Pantopus order right now.",
                        amber = true,
                    )
                "online_only" ->
                    ScanCouponUiState.Refused(
                        "Online only",
                        "This coupon is for orders on Pantopus, not in store.",
                        amber = true,
                    )
                else -> ScanCouponUiState.Refused(coupon.stateText.ifBlank { "Not valid" }, "This coupon can't be used.", amber = false)
            }

        fun setSubtotal(text: String) {
            _state.update { now ->
                if (now !is ScanCouponUiState.Confirm) return@update now
                val typed = text.take(SUBTOTAL_MAX)
                // The discount on screen was worked out for the subtotal before this one.
                val priced = now.coupon.takeIf { typed == now.subtotal } ?: now.coupon.copy(discount = null)
                now.copy(coupon = priced, subtotal = typed, error = null)
            }
        }

        /** Works the discount out on the server for the subtotal typed; nothing is written. */
        fun priceSubtotal() {
            val confirm = _state.value as? ScanCouponUiState.Confirm ?: return
            val request = scanned ?: return
            val cents = MoneyText.centsFromDollars(confirm.subtotal) ?: return
            _state.value = confirm.copy(pricing = true)
            viewModelScope.launch {
                val priced = offers.verifyCoupon(businessId, request.copy(receiptSubtotalCents = cents))
                _state.update { now ->
                    val still = now as? ScanCouponUiState.Confirm ?: return@update now
                    if (still.subtotal != confirm.subtotal) return@update still.copy(pricing = false)
                    when (priced) {
                        is NetworkResult.Success ->
                            if (priced.data.state == "valid") {
                                still.copy(
                                    coupon = priced.data,
                                    pricing = false,
                                )
                            } else {
                                shown(priced.data)
                            }
                        is NetworkResult.Failure -> still.copy(pricing = false)
                    }
                }
            }
        }

        fun redeem() {
            val confirm = _state.value as? ScanCouponUiState.Confirm ?: return
            val request = scanned ?: return
            if (confirm.redeeming) return
            val typed = confirm.subtotal.trim()
            val cents = MoneyText.centsFromDollars(typed)
            if (typed.isNotEmpty() && cents == null) {
                _state.value = confirm.copy(error = "Enter the receipt subtotal in dollars, like 24.50, or leave it empty.")
                return
            }
            _state.value = confirm.copy(redeeming = true, error = null)
            val sentAt = Instant.now()
            viewModelScope.launch {
                when (val result = offers.redeemCoupon(businessId, request.copy(receiptSubtotalCents = cents))) {
                    is NetworkResult.Success -> _state.value = ScanCouponUiState.Redeemed(result.data)
                    is NetworkResult.Failure -> {
                        // "Already redeemed" at the time of a try nobody answered: it was that try. At any other time the
                        // coupon was used somewhere else, and this sale gets no discount.
                        val usedAt = instantOf(redeemedAt(result.error))
                        val wasOurs = result.error.serverCode == ALREADY_REDEEMED && usedAt != null && unheard.any { usedAt in it }
                        if (result.error.mayHaveGoneThrough) {
                            unheard += sentAt.minusSeconds(CLOCKS_APART_S)..Instant.now().plusSeconds(CLOCKS_APART_S)
                        }
                        _state.value = if (wasOurs) redeemedEarlier(confirm) else afterRefusal(confirm, result.error)
                    }
                }
            }
        }

        /** The server got it and may have used the coupon up; one it turned away, or that was never signed in, did nothing. */
        private val NetworkError.mayHaveGoneThrough: Boolean
            get() =
                when (this) {
                    is NetworkError.Transport, is NetworkError.Decoding, is NetworkError.Server, NetworkError.RetriesExhausted -> true
                    else -> false
                }

        /** When an [ALREADY_REDEEMED] refusal says the coupon was used. */
        private fun redeemedAt(error: NetworkError): String? =
            (error as? NetworkError.ClientError)?.body?.let { runCatching { JSONObject(it).optString("redeemed_at") }.getOrNull() }

        private fun redeemedEarlier(confirm: ScanCouponUiState.Confirm) =
            ScanCouponUiState.Redeemed(CouponRedeemedDto(redeemed = true, headline = "Redeemed", offer = confirm.coupon.offer))

        private fun afterRefusal(
            confirm: ScanCouponUiState.Confirm,
            error: NetworkError,
        ): ScanCouponUiState =
            when (error.serverCode) {
                ALREADY_REDEEMED ->
                    ScanCouponUiState.Refused(
                        "Already redeemed",
                        usedWhen(redeemedAt(error))?.let { "This coupon was used $it. It can't be used again." }
                            ?: "This coupon was just used. It can't be used again.",
                        amber = true,
                    )
                "COUPON_EXPIRED", "QR_EXPIRED" ->
                    if (error.serverCode == "QR_EXPIRED") {
                        ScanCouponUiState.Entry(error = "That code timed out. Ask the customer to show it again.")
                    } else {
                        ScanCouponUiState.Refused("Expired", "This offer has ended.", amber = false)
                    }
                "COUPON_IN_USE" ->
                    ScanCouponUiState.Refused(
                        "In a checkout",
                        "The customer is using this coupon on a Pantopus order right now.",
                        amber = true,
                    )
                else -> confirm.copy(redeeming = false, error = scanMessage(error))
            }

        private fun scanMessage(error: NetworkError): String =
            when {
                error is NetworkError.NotFound -> "That isn't a coupon for this business."
                error.serverCode == "QR_EXPIRED" -> "That code timed out. Ask the customer to show it again."
                error.serverCode == "COUPON_CODE_INVALID" -> "That isn't a Pantopus coupon code."
                else -> error.moneyMessage("Couldn't check that coupon. Please try again.")
            }

        private companion object {
            const val ALREADY_REDEEMED = "ALREADY_REDEEMED"

            /** How far apart this phone's clock and the server's may be. */
            const val CLOCKS_APART_S = 60L
            const val CODE_MIN = 6
            const val CODE_MAX = 24
            const val SUBTOTAL_MAX = 9
            const val RESCAN_AFTER_MS = 5000L
        }
    }

/** The server's sentence, or [fallback]; a 404 here means the switch is off or the business isn't the person's. */
internal fun mailOffersMessage(
    error: NetworkError,
    fallback: String,
): String = if (error is NetworkError.NotFound) "Mail & Offers isn't available for this business yet." else error.moneyMessage(fallback)

private fun instantOf(iso: String?): Instant? =
    iso?.let { runCatching { Instant.parse(it) }.getOrNull() ?: runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

/** "just now", "12 min ago", "3 hr ago", or "on Dec 13" for an older use. */
internal fun usedWhen(
    iso: String?,
    now: Instant = Instant.now(),
): String? {
    val at = instantOf(iso) ?: return null
    val minutes = Duration.between(at, now).toMinutes()
    return when {
        minutes < 1 -> "just now"
        minutes < MINUTES_PER_HOUR -> "$minutes min ago"
        minutes < MINUTES_PER_DAY -> "${minutes / MINUTES_PER_HOUR} hr ago"
        else -> MoneyText.dayLabel(iso)?.let { "on $it" }
    }
}

private const val MINUTES_PER_HOUR = 60L
private const val MINUTES_PER_DAY = 24 * 60L
