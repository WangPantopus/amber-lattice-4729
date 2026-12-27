@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.CouponRedeemedDto
import app.pantopus.android.data.api.models.mailoffers.CouponRefusalDto
import app.pantopus.android.data.api.models.mailoffers.CouponScanRequest
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.MailSummaryCardDto
import app.pantopus.android.data.api.models.mailoffers.ScannedCouponDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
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
        /** The last 90 days; null while nothing arrived in them, and from an older server. */
        val card: MailSummaryCardDto? = null,
    ) : MailOffersUiState

    data object Empty : MailOffersUiState

    /** The server keeps the list from a business that isn't verified and published. Trying again wouldn't help. */
    data object NotVerified : MailOffersUiState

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
                            if (result.data.campaigns.isEmpty()) {
                                MailOffersUiState.Empty
                            } else {
                                MailOffersUiState.Loaded(result.data.campaigns, result.data.card)
                            }
                        is NetworkResult.Failure ->
                            if (result.error.serverCode == "business_not_verified") {
                                MailOffersUiState.NotVerified
                            } else {
                                MailOffersUiState.Error(mailOffersMessage(result.error, "Couldn't load your mail campaigns."))
                            }
                    }
            }
        }
    }

// ---- one campaign's numbers ----

sealed interface CampaignDashboardUiState {
    data object Loading : CampaignDashboardUiState

    data class Loaded(
        val metrics: CampaignMetricsDto,
        /** `pause`, `resume`, `end`, a suggestion's draft or reminder, a comparison or the profit answer while it is being asked. */
        val working: String? = null,
        /** The last answer is on screen and a newer one couldn't be read: when it came, in words. */
        val staleSince: String? = null,
    ) : CampaignDashboardUiState

    data class Error(
        val message: String,
    ) : CampaignDashboardUiState
}

/**
 * A campaign's page: the results the server writes for every app, its status and controls, what it is compared with and
 * the draft a suggestion's button makes (`GET …/metrics`, `POST …/draft-again`).
 */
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

        /** The earlier campaigns the owner chose to compare with; until then, the server's own pick. */
        private var compared: List<String>? = null
        private var readAt: LocalTime? = null

        /** Only the newest read counts: one that left before a choice was made never puts the old comparison back. */
        private var turn = 0

        private suspend fun read(): Boolean {
            val mine = ++turn
            val result = offers.metrics(businessId, campaignId, compared)
            if (mine != turn) return true
            when (result) {
                is NetworkResult.Success -> {
                    readAt = LocalTime.now()
                    _state.update { CampaignDashboardUiState.Loaded(result.data, (it as? CampaignDashboardUiState.Loaded)?.working) }
                }
                is NetworkResult.Failure ->
                    _state.update {
                        // The last answer stays, and says when it came.
                        (it as? CampaignDashboardUiState.Loaded)?.copy(staleSince = readAt?.format(CLOCK))
                            ?: CampaignDashboardUiState.Error(mailOffersMessage(result.error, "Couldn't load this campaign."))
                    }
            }
            return result is NetworkResult.Success
        }

        /** Read again while the page is open and in front. */
        fun poll() {
            if ((_state.value as? CampaignDashboardUiState.Loaded)?.working == null) viewModelScope.launch { read() }
        }

        /** Puts these earlier campaigns beside this one (none: an empty list); [done] once they are on the page. */
        fun compareWith(
            ids: List<String>,
            done: () -> Unit,
        ) {
            val shown = _state.value as? CampaignDashboardUiState.Loaded ?: return
            if (shown.working != null) return
            _state.value = shown.copy(working = COMPARE)
            viewModelScope.launch {
                val before = compared
                compared = ids
                if (read()) {
                    done()
                } else {
                    compared = before
                    _notice.emit("Couldn't compare those just now. Try again." to true)
                }
                atRest()
            }
        }

        /** The draft a suggestion's button makes: a new one, with one thing changed. Nothing is sent. */
        fun draftAgain(
            change: String,
            open: (campaignId: String, step: String, said: String?) -> Unit,
        ) {
            val shown = _state.value as? CampaignDashboardUiState.Loaded ?: return
            if (shown.working != null) return
            _state.value = shown.copy(working = DRAFT)
            viewModelScope.launch {
                when (val made = offers.draftAgain(businessId, campaignId, change)) {
                    is NetworkResult.Success -> open(made.data.campaign.id, made.data.step, made.data.said)
                    is NetworkResult.Failure ->
                        _notice.emit(mailOffersMessage(made.error, "Couldn't make that draft just now. Please try again.") to true)
                }
                atRest()
            }
        }

        /** "Remind me in 3 weeks", in place of sending the same mail again now. The page is read again: it says so. */
        fun remindLater() =
            asking(REMIND) {
                when (val result = offers.remindLater(businessId, campaignId)) {
                    is NetworkResult.Success -> {
                        _notice.emit(result.data.text to false)
                        read()
                    }
                    is NetworkResult.Failure ->
                        _notice.emit(mailOffersMessage(result.error, "Couldn't set that reminder just now. Please try again.") to true)
                }
            }

        /** What the business keeps of a full-price sale; null forgets it. Every number under it is the server's, so it is read again. */
        fun saveMargin(percent: Int?) =
            asking(MARGIN) {
                when (val result = offers.saveMargin(businessId, percent)) {
                    is NetworkResult.Success -> read()
                    is NetworkResult.Failure ->
                        _notice.emit(mailOffersMessage(result.error, "Couldn't save that just now. Please try again.") to true)
                }
            }

        private fun asking(
            what: String,
            block: suspend () -> Unit,
        ) {
            val shown = _state.value as? CampaignDashboardUiState.Loaded ?: return
            if (shown.working != null) return
            _state.value = shown.copy(working = what)
            viewModelScope.launch {
                block()
                atRest()
            }
        }

        private fun atRest() {
            _state.update { if (it is CampaignDashboardUiState.Loaded) it.copy(working = null) else it }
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
            atRest()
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
                atRest()
            }
        }

        companion object {
            const val CAMPAIGN_ID_KEY = "campaignId"
            const val FUND = "fund"
            const val COMPARE = "compare"
            const val DRAFT = "draft"
            const val REMIND = "remind"
            const val MARGIN = "margin"

            /** What a suggestion's button does: it waits on that button. */
            val SUGGESTED = setOf(DRAFT, REMIND)
            private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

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

    /** A valid coupon, before it is used up: the offer, what was spent (tapped, typed or left out), "Use this coupon". */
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

    /** Why it can't be used, in the server's words. [checking]: the same code is being looked up again. */
    data class Refused(
        val refusal: CouponRefusalDto,
        val checking: Boolean = false,
    ) : ScanCouponUiState
}

/**
 * Wave E: "Scan coupon" for a business's staff (`POST …/coupons/verify-qr`, then `…/redeem`). A scan or a typed code is
 * only looked up first; the coupon is used up when the person at the counter presses "Use this coupon", once.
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

        /** The good coupon being used: "Change the amount" goes back to it. */
        private var lookedUp: ScannedCouponDto? = null
        private var pricing: Job? = null

        private var lastScan: String? = null
        private var lastScanAt = 0L

        fun reset() {
            pricing?.cancel()
            scanned = null
            lookedUp = null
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
            _state.update {
                when (it) {
                    is ScanCouponUiState.Entry -> it.copy(checking = true, error = null)
                    is ScanCouponUiState.Refused -> it.copy(checking = true)
                    else -> it
                }
            }
            scanned = request
            viewModelScope.launch {
                when (val result = offers.verifyCoupon(businessId, request)) {
                    is NetworkResult.Success -> {
                        unheard.clear()
                        _state.value = shown(result.data)
                    }
                    is NetworkResult.Failure -> _state.value = ScanCouponUiState.Refused(refusalOf(result.error))
                }
            }
        }

        /**
         * A refusal's button. Too small a purchase goes back to the amount, a coupon in a checkout is looked up again, and any
         * other goes back to a new scan.
         */
        fun goOn(refusal: CouponRefusalDto) {
            val coupon = lookedUp
            val request = scanned
            when {
                refusal.kind == "min_purchase" && coupon != null -> _state.value = ScanCouponUiState.Confirm(coupon)
                refusal.kind == "in_checkout" && request != null -> verify(request)
                else -> reset()
            }
        }

        private fun shown(coupon: ScannedCouponDto): ScanCouponUiState =
            if (coupon.state == "valid") {
                lookedUp = coupon
                ScanCouponUiState.Confirm(coupon)
            } else {
                // An older server names no refusal: its own word for the state.
                ScanCouponUiState.Refused(
                    coupon.refusal ?: CouponRefusalDto(coupon.state, coupon.stateText.ifBlank { "Not valid" }, "It can’t be used here."),
                )
            }

        /** One of the business's usual amounts tapped in place of typing; a second tap on it clears it. */
        fun pickAmount(cents: Int) {
            val confirm = _state.value as? ScanCouponUiState.Confirm ?: return
            val picked = MoneyText.centsFromDollars(confirm.subtotal) == cents
            setSubtotal(if (picked) "" else String.format(Locale.US, "%d.%02d", cents / CENTS, cents % CENTS))
        }

        fun setSubtotal(text: String) {
            _state.update { now ->
                if (now !is ScanCouponUiState.Confirm) return@update now
                val typed = text.take(SUBTOTAL_MAX)
                // The discount on screen was worked out for the subtotal before this one.
                val priced = now.coupon.takeIf { typed == now.subtotal } ?: now.coupon.copy(discount = null)
                now.copy(coupon = priced, subtotal = typed, pricing = false, error = null)
            }
            pricing?.cancel()
            pricing =
                viewModelScope.launch {
                    delay(PRICE_AFTER_MS)
                    priceSubtotal()
                }
        }

        /** Works the discount out on the server for the amount shown, shortly after it was typed or tapped; nothing is written. */
        private fun priceSubtotal() {
            val confirm = _state.value as? ScanCouponUiState.Confirm ?: return
            val request = scanned ?: return
            val cents = MoneyText.centsFromDollars(confirm.subtotal) ?: return
            if (confirm.redeeming) return
            _state.value = confirm.copy(pricing = true)
            viewModelScope.launch {
                val priced = offers.verifyCoupon(businessId, request.copy(receiptSubtotalCents = cents))
                _state.update { now ->
                    val still = now as? ScanCouponUiState.Confirm ?: return@update now
                    if (still.subtotal != confirm.subtotal) return@update still.copy(pricing = false)
                    when (priced) {
                        is NetworkResult.Success ->
                            if (priced.data.state == "valid") {
                                // The amounts to tap stay as they were first offered.
                                still.copy(coupon = still.coupon.copy(discount = priced.data.discount), pricing = false)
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
                _state.value = confirm.copy(error = "Enter an amount in dollars, like 24.50, or leave it empty.")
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

        /** Too small an amount, or a coupon that turns out not to be good: said in the server's words; anything else can be tried again. */
        private fun afterRefusal(
            confirm: ScanCouponUiState.Confirm,
            error: NetworkError,
        ): ScanCouponUiState =
            refusalIn(error)?.let { ScanCouponUiState.Refused(it) }
                ?: confirm.copy(redeeming = false, error = error.moneyMessage("Couldn't use this coupon. Please try again."))

        private fun refusalOf(error: NetworkError): CouponRefusalDto =
            refusalIn(error)
                // No answer (no connection, say): the same code is tried again, as one held by a checkout is.
                ?: CouponRefusalDto(
                    kind = "in_checkout",
                    title = "Couldn’t check this coupon",
                    body = error.moneyMessage("Please try again."),
                    button = "Try again",
                )

        /** The refusal in an error's body. A 404's body doesn't reach the app: these are the server's words for it. */
        private fun refusalIn(error: NetworkError): CouponRefusalDto? {
            if (error is NetworkError.NotFound) {
                return CouponRefusalDto("not_found", "This isn’t one of your coupons", "Check the code, or ask to see the coupon again.")
            }
            val body = (error as? NetworkError.ClientError)?.body ?: return null
            val said = runCatching { JSONObject(body).optJSONObject("refusal") }.getOrNull() ?: return null
            return CouponRefusalDto(said.optString("kind"), said.optString("title"), said.optString("body"), said.optString("button"))
        }

        private companion object {
            const val ALREADY_REDEEMED = "ALREADY_REDEEMED"

            /** How far apart this phone's clock and the server's may be. */
            const val CLOCKS_APART_S = 60L
            const val CODE_MIN = 6
            const val CODE_MAX = 24
            const val SUBTOTAL_MAX = 9
            const val RESCAN_AFTER_MS = 5000L
            const val PRICE_AFTER_MS = 300L
            const val CENTS = 100
        }
    }

/** The server's sentence, or [fallback]; a 404 here means the switch is off or the business isn't the person's. */
internal fun mailOffersMessage(
    error: NetworkError,
    fallback: String,
): String = if (error is NetworkError.NotFound) "Mail & Offers isn't available for this business yet." else error.moneyMessage(fallback)

private fun instantOf(iso: String?): Instant? =
    iso?.let { runCatching { Instant.parse(it) }.getOrNull() ?: runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
