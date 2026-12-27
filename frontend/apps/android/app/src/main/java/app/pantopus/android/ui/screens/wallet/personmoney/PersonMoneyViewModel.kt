@file:Suppress("TooManyFunctions")

package app.pantopus.android.ui.screens.wallet.personmoney

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.money.MoneyPeopleDto
import app.pantopus.android.data.api.models.money.PersonMoneyRequest
import app.pantopus.android.data.api.models.money.PersonPayDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.confirmRefusal
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.money.MoneyRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.SendQuoteUi
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID
import javax.inject.Inject

/** "Request money" (I ask you) or "Pay" (I pay you), in a one-to-one chat between two people (money loop, Dec 3). */
enum class PersonMoneyMode { Request, Pay }

/** What the chat may offer, read from `GET /api/money/people/{userId}`. */
sealed interface PersonMoneyOffer {
    data object Unknown : PersonMoneyOffer

    data class Known(val people: MoneyPeopleDto) : PersonMoneyOffer {
        /** "Request money" shows when allowed, or with "Set up payouts first" when only the asker's payouts are missing. */
        val showsRequest: Boolean get() = people.canRequest || people.requestBlocked?.code == PersonMoneyViewModel.PAYOUTS_NOT_READY

        /** "Pay" shows when allowed, or with "Sam can't take payments yet." when only the receiver's sign-up is missing. */
        val showsPay: Boolean get() = people.canPay || people.payBlocked?.code == PersonMoneyViewModel.THEY_CANNOT_RECEIVE
    }
}

/** Things the sheet's host does once: close with a note, or present Stripe's card sheet. */
sealed interface PersonMoneyEvent {
    data class Done(val message: String) : PersonMoneyEvent

    data class PresentCheckout(val payment: PersonPayDto) : PersonMoneyEvent

    data class Notice(val message: String) : PersonMoneyEvent
}

/**
 * The one sheet behind "Request money" and "Pay": an amount and what it is for, the server's fee lines on a request,
 * and the server's refusals in its own words. Both make the same request row (`POST /api/money/requests` or
 * `POST /api/money/pay`); a Pay goes straight on to the card sheet and is confirmed with the invoice's `confirm`.
 * One `client_request_id` per draft, kept across retries, so a lost answer never sends twice.
 */
@HiltViewModel
class PersonMoneyViewModel
    @Inject
    constructor(
        private val money: MoneyRepository,
        private val invoices: BusinessInvoicesRepository,
        private val savedState: SavedStateHandle,
    ) : ViewModel() {
        private var otherUserId: String = ""

        private val _offer = MutableStateFlow<PersonMoneyOffer>(PersonMoneyOffer.Unknown)
        val offer: StateFlow<PersonMoneyOffer> = _offer.asStateFlow()

        private val _mode = MutableStateFlow(PersonMoneyMode.Request)
        val mode: StateFlow<PersonMoneyMode> = _mode.asStateFlow()

        private val _amount = MutableStateFlow("")
        val amount: StateFlow<String> = _amount.asStateFlow()

        private val _whatFor = MutableStateFlow("")
        val whatFor: StateFlow<String> = _whatFor.asStateFlow()

        private val _error = MutableStateFlow<String?>(null)
        val error: StateFlow<String?> = _error.asStateFlow()

        private val _sending = MutableStateFlow(false)
        val sending: StateFlow<Boolean> = _sending.asStateFlow()

        /** The server asked for "I'm 18 or older" once before money between people (403 `ADULT_CONFIRM_NEEDED`). */
        private val _needsAdultConfirm = MutableStateFlow(false)
        val needsAdultConfirm: StateFlow<Boolean> = _needsAdultConfirm.asStateFlow()

        private val _quote = MutableStateFlow(SendQuoteUi())

        /** A request's fee lines: what they pay, what Pantopus keeps, the card fee, what reaches you. */
        val quote: StateFlow<SendQuoteUi> = _quote.asStateFlow()

        private val _events = MutableSharedFlow<PersonMoneyEvent>(extraBufferCapacity = 4)
        val events: SharedFlow<PersonMoneyEvent> = _events.asSharedFlow()

        private var quoteJob: Job? = null

        /**
         * The Pay that is on the card sheet now, confirmed once Stripe says it went through. Kept in the screen's saved state, so a result that arrives after the
         * system restarted the app is still confirmed with the server and answered on screen.
         */
        private var payingInvoiceId: String?
            get() = savedState[PAYING_INVOICE_KEY]
            set(value) {
                savedState[PAYING_INVOICE_KEY] = value
            }

        init {
            watchQuote()
        }

        /** Reads what this chat may offer for [userId]; again on each call, since sign-ups and blocks change. */
        fun load(userId: String) {
            if (userId.isBlank()) return
            if (userId != otherUserId) {
                otherUserId = userId
                _offer.value = PersonMoneyOffer.Unknown
                reset()
            }
            viewModelScope.launch {
                val result = money.people(userId)
                if (userId != otherUserId) return@launch
                if (result is NetworkResult.Success) _offer.value = PersonMoneyOffer.Known(result.data)
            }
        }

        /** Opens the sheet in [mode]; an unsent draft of the same mode is kept. */
        fun open(mode: PersonMoneyMode) {
            if (mode != _mode.value) reset()
            _mode.value = mode
            _error.value = null
            load(otherUserId)
        }

        fun setAmount(value: String) {
            _amount.value = value
            _error.value = null
        }

        fun setWhatFor(value: String) {
            _whatFor.value = value
            _error.value = null
        }

        private fun reset() {
            _amount.value = ""
            _whatFor.value = ""
            _error.value = null
            _needsAdultConfirm.value = false
            _quote.value = SendQuoteUi()
        }

        @OptIn(FlowPreview::class)
        private fun watchQuote() {
            viewModelScope.launch {
                combine(_amount, _mode, _offer) { _, _, _ -> Unit }
                    .debounce(QUOTE_DEBOUNCE_MILLIS)
                    .collect { requote() }
            }
        }

        /** A request's fee lines, from `POST /api/money/requests/quote`; a Pay shows none (the payer pays the amount). */
        private fun requote() {
            quoteJob?.cancel()
            val cents = MoneyText.centsFromDollars(_amount.value.trim())?.takeIf { it > 0 }
            val known = _offer.value as? PersonMoneyOffer.Known
            val canAsk = known?.people?.let { it.canRequest && it.requestBlocked == null } == true
            if (_mode.value != PersonMoneyMode.Request || cents == null || !canAsk) {
                _quote.value = SendQuoteUi()
                return
            }
            _quote.value = _quote.value.copy(loading = true, error = null)
            quoteJob =
                viewModelScope.launch {
                    _quote.value =
                        when (val result = money.quotePersonRequest(cents)) {
                            is NetworkResult.Success -> SendQuoteUi(quote = result.data)
                            is NetworkResult.Failure -> SendQuoteUi(error = result.error.moneyMessage("Couldn't work out the fees."))
                        }
                }
        }

        /**
         * "I'm 18 or older", asked once: shown before the first send when the server has no confirmation, or after a
         * 403 `ADULT_CONFIRM_NEEDED`, when the send that asked for it then goes again.
         */
        fun confirmAdult() {
            if (_sending.value) return
            val retry = _needsAdultConfirm.value
            _sending.value = true
            viewModelScope.launch {
                when (val result = money.adultConfirm()) {
                    is NetworkResult.Success -> {
                        _needsAdultConfirm.value = false
                        (_offer.value as? PersonMoneyOffer.Known)?.let { known ->
                            _offer.value = known.copy(people = known.people.copy(me = known.people.me.copy(adultConfirmed = true)))
                        }
                        _sending.value = false
                        if (retry) send()
                    }
                    is NetworkResult.Failure -> {
                        _sending.value = false
                        _error.value = result.error.moneyMessage("Couldn't confirm. Try again.")
                    }
                }
            }
        }

        /** Sends the request, or starts the payment, after checking the amount and what it is for against the limits. */
        fun send() {
            if (_sending.value || otherUserId.isBlank()) return
            val limits = (_offer.value as? PersonMoneyOffer.Known)?.people?.limits
            val minCents = limits?.minCents ?: DEFAULT_MIN_CENTS
            val maxCents = limits?.maxCents ?: DEFAULT_MAX_CENTS
            val cents = MoneyText.centsFromDollars(_amount.value.trim())
            if (cents == null || cents < minCents || cents > maxCents) {
                _error.value = "Choose an amount from ${MoneyText.money(minCents)} to ${MoneyText.money(maxCents)}."
                return
            }
            val whatFor = _whatFor.value.trim()
            val minWords = limits?.whatForMin ?: DEFAULT_WHAT_FOR_MIN
            val maxWords = limits?.whatForMax ?: DEFAULT_WHAT_FOR_MAX
            if (whatFor.length !in minWords..maxWords) {
                _error.value = "Say what it's for ($minWords to $maxWords characters)."
                return
            }
            val draft = PersonMoneyRequest(toUserId = otherUserId, amountCents = cents, whatFor = whatFor, clientRequestId = "")
            val requestId = pendingRequest?.takeIf { it.first == draft }?.second ?: UUID.randomUUID().toString()
            pendingRequest = draft to requestId
            val body = draft.copy(clientRequestId = requestId)
            _error.value = null
            _sending.value = true
            viewModelScope.launch {
                if (_mode.value == PersonMoneyMode.Request) sendRequest(body) else startPay(body)
                _sending.value = false
            }
        }

        private suspend fun sendRequest(body: PersonMoneyRequest) {
            when (val result = money.createRequest(body)) {
                is NetworkResult.Success -> {
                    pendingRequest = null
                    reset()
                    _events.emit(PersonMoneyEvent.Done("Request sent."))
                }
                is NetworkResult.Failure -> refused(result.error, "Couldn't send the request. Try again.")
            }
        }

        private suspend fun startPay(body: PersonMoneyRequest) {
            when (val result = money.pay(body)) {
                is NetworkResult.Success -> {
                    if (result.data.clientSecret.isNullOrBlank()) {
                        _error.value = "Couldn't start the payment. Try again."
                        return
                    }
                    payingInvoiceId = result.data.invoiceId
                    _events.emit(PersonMoneyEvent.PresentCheckout(result.data))
                }
                is NetworkResult.Failure -> {
                    // That payment is over (it went through after all, or was closed): the next one is new.
                    if (result.error.moneyCode() in PAY_OVER_CODES) pendingRequest = null
                    refused(result.error, "Couldn't start the payment. Try again.")
                }
            }
        }

        private fun refused(
            error: NetworkError,
            fallback: String,
        ) {
            if (error.moneyCode() == ADULT_CONFIRM_NEEDED) _needsAdultConfirm.value = true
            _error.value = error.moneyMessage(fallback)
            // The other person's sign-up, a block or a limit may have changed: read what the chat offers again.
            load(otherUserId)
        }

        /** Stripe's card sheet closed: confirm a completed Pay with the server, which writes the card into the chat. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            val invoiceId = payingInvoiceId ?: return
            when (outcome) {
                CheckoutOutcome.Paid -> {
                    payingInvoiceId = null
                    _sending.value = true
                    viewModelScope.launch {
                        confirmPay(invoiceId)
                        _sending.value = false
                    }
                }
                CheckoutOutcome.Canceled -> _events.tryEmit(PersonMoneyEvent.Notice("Payment canceled."))
                is CheckoutOutcome.Declined -> _error.value = outcome.message ?: "Your card was declined."
            }
        }

        /**
         * The card was accepted; the server says whether the payment went through. It may refuse at this moment (a total
         * would be passed): nothing was taken then, and its sentence says so. Any other failed confirm leaves the answer
         * open (Stripe's webhook settles it too): it was paid only if the card, read once more, says so.
         */
        private suspend fun confirmPay(invoiceId: String) {
            val error = (invoices.confirmInvoicePayment(invoiceId) as? NetworkResult.Failure)?.error
            val refusal = error?.confirmRefusal()
            if (refusal != null) {
                _error.value = refusal
                return
            }
            if (error != null && (money.card(invoiceId) as? NetworkResult.Success)?.data?.state != "paid") {
                _error.value = PAYMENT_UNCONFIRMED
                // The sheet is gone when the phone was turned or the app restarted meanwhile: the chat says it then.
                _events.emit(PersonMoneyEvent.Notice(PAYMENT_UNCONFIRMED))
                return
            }
            pendingRequest = null
            reset()
            _events.emit(PersonMoneyEvent.Done("Paid."))
        }

        private fun NetworkError.moneyCode(): String? {
            val body =
                when (this) {
                    is NetworkError.ClientError -> body
                    is NetworkError.Forbidden -> body
                    is NetworkError.Server -> body
                    else -> null
                } ?: return null
            return runCatching { JSONObject(body).optString("code") }.getOrNull()?.takeIf { it.isNotBlank() }
        }

        companion object {
            /**
             * One id per draft, so a retry is the same request. It outlives the chat's screen: a Pay nobody could confirm,
             * left to look at the chat and made again, is still that payment and never a second charge.
             */
            private var pendingRequest: Pair<PersonMoneyRequest, String>? = null

            /** The payment may have gone through, so nothing is claimed either way. The same words as iOS's. */
            private const val PAYMENT_UNCONFIRMED = "We couldn't confirm this payment yet. Check the chat before paying again."
            private val PAY_OVER_CODES = setOf("ALREADY_PAID", "ALREADY_CLOSED")
            const val PAYOUTS_NOT_READY = "PAYOUTS_NOT_READY"
            const val THEY_CANNOT_RECEIVE = "THEY_CANNOT_RECEIVE"
            private const val ADULT_CONFIRM_NEEDED = "ADULT_CONFIRM_NEEDED"
            private const val PAYING_INVOICE_KEY = "person_money_paying_invoice_id"
            private const val QUOTE_DEBOUNCE_MILLIS = 300L
            private const val DEFAULT_MIN_CENTS = 100
            private const val DEFAULT_MAX_CENTS = 200_000
            private const val DEFAULT_WHAT_FOR_MIN = 3
            private const val DEFAULT_WHAT_FOR_MAX = 140
        }
    }
