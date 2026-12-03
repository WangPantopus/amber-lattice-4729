@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentDto
import app.pantopus.android.data.api.models.businesses.BusinessRefundRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.moments.serverCode
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/** What the payment sheet shows. */
sealed interface PaymentDetailState {
    data object Hidden : PaymentDetailState

    data class Loading(val paymentId: String) : PaymentDetailState

    data class Loaded(val payment: BusinessPaymentDto) : PaymentDetailState

    data class Error(val paymentId: String, val message: String) : PaymentDetailState
}

/** Full or part, as the refund sheet's segmented control offers them. */
enum class RefundMode { Full, Part }

/** The refund form under a payment. */
data class RefundForm(
    val mode: RefundMode = RefundMode.Full,
    /** Dollars as typed for a part. */
    val partText: String = "",
    val isRefunding: Boolean = false,
    val error: String? = null,
    /** "Contact Pantopus support" goes with a refusal the business can't fix itself. */
    val needsSupport: Boolean = false,
)

/**
 * One payment, as the business sees it, and its refund (Wave A). Every line, the payout text and what can be refunded
 * come from the server; the sheet only lets the business choose all or part. A refund attempt keeps one
 * `client_request_id` until it succeeds or the business changes what it asks for, so a retry (a lost reply, a 503
 * `refund_pending`) is the same refund, never a second.
 */
@HiltViewModel
class BusinessPaymentDetailViewModel
    @Inject
    constructor(
        private val money: BusinessMoneyRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(SEND_MONEY_BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<PaymentDetailState>(PaymentDetailState.Hidden)
        val state: StateFlow<PaymentDetailState> = _state.asStateFlow()

        private val _hub = MutableStateFlow<BusinessMoneyHubDto?>(null)
        val hub: StateFlow<BusinessMoneyHubDto?> = _hub.asStateFlow()

        private val _form = MutableStateFlow(RefundForm())
        val form: StateFlow<RefundForm> = _form.asStateFlow()

        /** "Refunded." once a refund lands, for the host's toast and list refresh. */
        private val _refunded = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val refunded: SharedFlow<String> = _refunded.asSharedFlow()

        private var load: Job? = null

        /** The attempt a request id belongs to: (payment, amount or null for all). */
        private var attempt: Pair<Pair<String, Int?>, String>? = null

        fun open(paymentId: String) {
            _form.value = RefundForm()
            attempt = null
            fetch(paymentId)
            if (_hub.value == null) {
                viewModelScope.launch { (money.hub(businessId) as? NetworkResult.Success)?.let { _hub.value = it.data } }
            }
        }

        fun close() {
            load?.cancel()
            _state.value = PaymentDetailState.Hidden
        }

        fun retry() {
            val id =
                when (val current = _state.value) {
                    is PaymentDetailState.Error -> current.paymentId
                    is PaymentDetailState.Loading -> current.paymentId
                    is PaymentDetailState.Loaded -> current.payment.id
                    PaymentDetailState.Hidden -> return
                }
            fetch(id)
        }

        private fun fetch(paymentId: String) {
            load?.cancel()
            _state.value = PaymentDetailState.Loading(paymentId)
            load =
                viewModelScope.launch {
                    _state.value =
                        when (val result = money.payment(businessId, paymentId)) {
                            is NetworkResult.Success -> {
                                val payment = result.data.payment
                                val refundable = payment.refundable
                                // Offer what the server allows: Part when a full refund isn't.
                                if (refundable != null && !refundable.fullAllowed && refundable.canPartial) {
                                    _form.value = _form.value.copy(mode = RefundMode.Part)
                                }
                                PaymentDetailState.Loaded(payment)
                            }
                            is NetworkResult.Failure ->
                                PaymentDetailState.Error(paymentId, result.error.moneyMessage("Couldn't load this payment."))
                        }
                }
        }

        fun setMode(mode: RefundMode) {
            _form.value = _form.value.copy(mode = mode, error = null, needsSupport = false)
        }

        fun setPartText(text: String) {
            _form.value = _form.value.copy(partText = text, error = null, needsSupport = false)
        }

        /** The amount this refund asks for: null for all that is left, or the typed part in cents. */
        fun requestedCents(): Result<Int?> {
            val form = _form.value
            if (form.mode == RefundMode.Full) return Result.success(null)
            val cents = MoneyText.centsFromDollars(form.partText)
            return if (cents == null || cents <= 0) {
                Result.failure(IllegalArgumentException("Enter the amount to refund in dollars, like 20.00."))
            } else {
                Result.success(cents)
            }
        }

        fun refund() {
            val payment = (_state.value as? PaymentDetailState.Loaded)?.payment ?: return
            if (_form.value.isRefunding) return
            val amount =
                requestedCents().getOrElse {
                    _form.value = _form.value.copy(error = it.message)
                    return
                }
            val key = payment.id to amount
            val requestId = attempt?.takeIf { it.first == key }?.second ?: UUID.randomUUID().toString().also { attempt = key to it }
            _form.value = _form.value.copy(isRefunding = true, error = null, needsSupport = false)
            viewModelScope.launch {
                val result =
                    money.refund(
                        businessId,
                        payment.id,
                        BusinessRefundRequest(amountCents = amount, clientRequestId = requestId),
                    )
                when (result) {
                    is NetworkResult.Success -> {
                        attempt = null
                        _form.value = RefundForm()
                        _state.value = PaymentDetailState.Loaded(result.data.payment)
                        _refunded.emit(if (amount == null) "Refunded in full." else "Refunded ${MoneyText.money(amount)}.")
                    }
                    is NetworkResult.Failure -> {
                        val code = result.error.serverCode
                        // A refund the server is still finishing keeps its id, so trying again is the same refund.
                        if (code != REFUND_PENDING) attempt = attempt?.takeIf { code == null }
                        _form.value =
                            _form.value.copy(
                                isRefunding = false,
                                error = result.error.moneyMessage("Couldn't refund this payment. Please try again."),
                                needsSupport = code == WINDOW_CLOSED,
                            )
                        // The payment moved on (paid out, disputed, already refunded): show it as it is now.
                        if (code in RELOAD_CODES) fetch(payment.id)
                    }
                }
            }
        }

        private companion object {
            const val REFUND_PENDING = "refund_pending"
            const val WINDOW_CLOSED = "refund_window_closed"
            val RELOAD_CODES = setOf(WINDOW_CLOSED, "disputed", "refund_in_progress", "SESSIONS_USED", "PARTIAL_UNAVAILABLE")
        }
    }
