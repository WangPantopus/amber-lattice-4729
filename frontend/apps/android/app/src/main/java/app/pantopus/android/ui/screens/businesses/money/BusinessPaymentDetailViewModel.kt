@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessFeeQuestionRequest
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

/** The payment a link asked Money to open (`?tab=money&payment=`): Money takes it once it is there and has loaded. */
object BusinessPaymentWanted {
    private val _wanted = MutableStateFlow<Wanted?>(null)
    val wanted: StateFlow<Wanted?> = _wanted.asStateFlow()

    data class Wanted(val businessId: String, val paymentId: String)

    fun want(
        businessId: String,
        paymentId: String,
    ) {
        _wanted.value = Wanted(businessId, paymentId)
    }

    /** The payment wanted at [businessId], once. */
    fun take(businessId: String): String? {
        val now = _wanted.value?.takeIf { it.businessId.equals(businessId, ignoreCase = true) } ?: return null
        _wanted.value = null
        return now.paymentId
    }

    /** The person may not see the money, or signed out: it must not open later, nor for the next person on this phone. */
    fun clear() {
        _wanted.value = null
    }
}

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

/** "This was already my customer": how they knew them and why, as picked and typed. */
data class FeeQuestionForm(
    val isOpen: Boolean = false,
    val way: String? = null,
    val reason: String = "",
    val isSending: Boolean = false,
    val error: String? = null,
) {
    /** A way is picked and the reason has the five characters the server asks for. */
    val canSend: Boolean get() = way != null && !isSending && reason.trim().length >= MIN_REASON

    private companion object {
        const val MIN_REASON = 5
    }
}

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

        /** Kept in the screen's saved state, so a refund whose answer was lost is retried as the same one. */
        private val saved = savedStateHandle

        private val _state = MutableStateFlow<PaymentDetailState>(PaymentDetailState.Hidden)
        val state: StateFlow<PaymentDetailState> = _state.asStateFlow()

        private val _hub = MutableStateFlow<BusinessMoneyHubDto?>(null)
        val hub: StateFlow<BusinessMoneyHubDto?> = _hub.asStateFlow()

        private val _form = MutableStateFlow(RefundForm())
        val form: StateFlow<RefundForm> = _form.asStateFlow()

        private val _feeForm = MutableStateFlow(FeeQuestionForm())
        val feeForm: StateFlow<FeeQuestionForm> = _feeForm.asStateFlow()

        /** "Refunded." once a refund lands, for the host's toast and list refresh. */
        private val _refunded = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val refunded: SharedFlow<String> = _refunded.asSharedFlow()

        private var load: Job? = null

        /**
         * The refund attempt still open on a payment: its payment and amount ("<payment id>:<cents or all>") and its
         * request id. It stays until the server answers the
         * refund or refuses it with a 4xx (nothing was refunded); after a 5xx, a lost answer or `refund_pending` the
         * next try sends the same id, which the server answers as the same refund, never a second.
         */
        private var attempt: Pair<String, String>?
            get() {
                val payment = saved.get<String>(ATTEMPT_PAYMENT_KEY) ?: return null
                val id = saved.get<String>(ATTEMPT_ID_KEY) ?: return null
                return payment to id
            }
            set(value) {
                saved[ATTEMPT_PAYMENT_KEY] = value?.first
                saved[ATTEMPT_ID_KEY] = value?.second
            }

        fun open(paymentId: String) {
            _form.value = RefundForm()
            _feeForm.value = FeeQuestionForm()
            // Another payment's open attempt can't be this one's; the same payment keeps its attempt.
            if (attempt?.first?.startsWith("$paymentId:") != true) attempt = null
            fetch(paymentId)
            if (_hub.value == null) {
                viewModelScope.launch { (money.hub(businessId) as? NetworkResult.Success)?.let { _hub.value = it.data } }
            }
        }

        /** Opens the payment a link named here, if one did. */
        fun openWanted() {
            BusinessPaymentWanted.take(businessId)?.let(::open)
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
                                allowedMode(payment)
                                PaymentDetailState.Loaded(payment)
                            }
                            is NetworkResult.Failure ->
                                PaymentDetailState.Error(paymentId, result.error.moneyMessage("Couldn't load this payment."))
                        }
                }
        }

        /** Moves Full / Part to one the server allows for [payment]: Part when only a part is, Full when only all is. */
        private fun allowedMode(payment: BusinessPaymentDto) {
            val refundable = payment.refundable ?: return
            val mode = _form.value.mode
            val next =
                when {
                    mode == RefundMode.Full && !refundable.fullAllowed && refundable.canPartial -> RefundMode.Part
                    mode == RefundMode.Part && !refundable.canPartial && refundable.fullAllowed -> RefundMode.Full
                    else -> mode
                }
            if (next != mode) _form.value = _form.value.copy(mode = next)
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
            // One id for one refund: this payment and this amount. A retry of the same amount sends the same id (the
            // server answers it as the same refund); another amount is another refund and gets its own id, so the
            // server never answers it with the first one's.
            val draft = "${payment.id}:${amount ?: "all"}"
            val requestId =
                attempt?.takeIf { it.first == draft }?.second
                    ?: UUID.randomUUID().toString().also { attempt = draft to it }
            _form.value = _form.value.copy(isRefunding = true, error = null, needsSupport = false)
            viewModelScope.launch {
                val result =
                    money.refund(
                        businessId,
                        payment.id,
                        BusinessRefundRequest(
                            amountCents = amount,
                            clientRequestId = requestId,
                            // What this screen shows as already refunded: a refund from a stale screen is refused.
                            expectedRefundedCents = payment.refundedCents,
                        ),
                    )
                when (result) {
                    is NetworkResult.Success -> {
                        attempt = null
                        _form.value = RefundForm()
                        allowedMode(result.data.payment)
                        _state.value = PaymentDetailState.Loaded(result.data.payment)
                        _refunded.emit(if (amount == null) "Refunded in full." else "Refunded ${MoneyText.money(amount)}.")
                    }
                    is NetworkResult.Failure -> {
                        val error = result.error
                        // A 4xx refused the refund and nothing was refunded: the next one is new. Anything else (5xx,
                        // `refund_pending`, a lost or unreadable answer) may have refunded, so its id is kept.
                        if (error.code in CLIENT_REFUSALS) attempt = null
                        _form.value =
                            _form.value.copy(
                                isRefunding = false,
                                error = error.moneyMessage("Couldn't refund this payment. Please try again."),
                                needsSupport = error.serverCode in SUPPORT_CODES,
                            )
                        // Show the payment as it is now, whatever happened.
                        refetch(payment.id)
                    }
                }
            }
        }

        fun openFeeQuestion(open: Boolean) {
            _feeForm.value = _feeForm.value.copy(isOpen = open, error = null)
        }

        fun setFeeWay(way: String) {
            _feeForm.value = _feeForm.value.copy(way = way, error = null)
        }

        fun setFeeReason(reason: String) {
            _feeForm.value = _feeForm.value.copy(reason = reason.take(MAX_FEE_REASON), error = null)
        }

        /** Sends the question. A lost answer can be sent again: the server reads the first question back. */
        fun askAboutFee() {
            val payment = (_state.value as? PaymentDetailState.Loaded)?.payment ?: return
            val form = _feeForm.value
            val way = form.way ?: return
            if (!form.canSend) return
            _feeForm.value = form.copy(isSending = true, error = null)
            viewModelScope.launch {
                when (val result = money.askAboutFee(businessId, payment.id, BusinessFeeQuestionRequest(form.reason.trim(), way))) {
                    is NetworkResult.Success -> {
                        if ((_state.value as? PaymentDetailState.Loaded)?.payment?.id != payment.id) return@launch
                        _feeForm.value = FeeQuestionForm()
                        _state.value = PaymentDetailState.Loaded(result.data.payment)
                    }
                    is NetworkResult.Failure -> {
                        if ((_state.value as? PaymentDetailState.Loaded)?.payment?.id != payment.id) return@launch
                        _feeForm.value =
                            _feeForm.value.copy(
                                isSending = false,
                                error = result.error.moneyMessage("Couldn't send this. Please try again."),
                            )
                        // Something changed meanwhile: the payment as it is now, under the server's words.
                        refetch(payment.id)
                    }
                }
            }
        }

        /** Reloads the payment under the form, keeping the form's message. */
        private fun refetch(paymentId: String) {
            load?.cancel()
            load =
                viewModelScope.launch {
                    val payment = (money.payment(businessId, paymentId) as? NetworkResult.Success)?.data?.payment ?: return@launch
                    allowedMode(payment)
                    _state.value = PaymentDetailState.Loaded(payment)
                }
        }

        private companion object {
            const val ATTEMPT_PAYMENT_KEY = "money.refund.attemptPayment"
            const val ATTEMPT_ID_KEY = "money.refund.attemptId"
            const val MAX_FEE_REASON = 500
            val CLIENT_REFUSALS = 400..499
            val SUPPORT_CODES = setOf("refund_window_closed", "refund_failed", "disputed")
        }
    }
