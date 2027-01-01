@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.phone_verify

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.phone.PhoneChannel
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.CommerceProblem
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.phone.PhoneVerificationRepository
import app.pantopus.android.ui.screens.place.verify.formatUsNumber
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The number, and the code and number while the sheet is open: in memory only, never saved, logged or in a route. */
data class PhoneVerifyUi(
    /** The code is on its way: its six boxes are up. */
    val codeSent: Boolean = false,
    /** The ten digits as typed. */
    val digits: String = "",
    val code: String = "",
    /** How the last code went out. */
    val channel: String = PhoneChannel.SMS,
    /** The channel being asked for now; null while nothing is sent. */
    val sending: String? = null,
    val checking: Boolean = false,
    val error: String? = null,
    /** The number can't take a text (a landline): only a call will do. */
    val callOnly: Boolean = false,
    /** When a code can be asked for again (elapsed realtime, ms): the usual wait, or the one the server asked for. */
    val resendAt: Long = 0L,
    /** The number [resendAt] is for; null when a server rate limit holds every number. */
    val heldDigits: String? = null,
    /** When the first code for this number was asked for (elapsed realtime, ms); 0 until one goes out. */
    val firstSentAtMs: Long = 0L,
) {
    /** When this number can be sent a code; 0 when it waits for nothing. Every way of sending keeps to it. */
    val sendAt: Long get() = if (resendAt > 0L && (heldDigits == null || digits == heldDigits)) resendAt else 0L

    val canSend: Boolean get() = digits.length == US_DIGITS && sending == null && !checking
    val canCheck: Boolean get() = codeSent && code.length == CODE_LENGTH && !checking && sending == null

    /** "(360) 555-0142". */
    val number: String get() = formatUsNumber(digits)

    val busy: Boolean get() = sending != null || checking

    companion object {
        const val US_DIGITS = 10
        const val CODE_LENGTH = 6
    }
}

/** Proves the account's own mobile number in two steps: a code by text or call, and the code back. */
@HiltViewModel
class PhoneVerifyViewModel
    @Inject
    constructor(
        private val phones: PhoneVerificationRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(PhoneVerifyUi())
        val ui: StateFlow<PhoneVerifyUi> = _ui.asStateFlow()

        private val _verified = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** The number is the account's now. */
        val verified: SharedFlow<Unit> = _verified.asSharedFlow()

        private var job: Job? = null

        /** The sheet went: it starts empty the next time. Turning the phone keeps it as it is. */
        fun reset() {
            job?.cancel()
            _ui.value = PhoneVerifyUi()
        }

        fun typeNumber(typed: String) {
            val all = typed.filter(Char::isDigit)
            // A leading country 1 (a contact's number pasted whole) is dropped.
            val digits = if (all.length > PhoneVerifyUi.US_DIGITS && all.startsWith("1")) all.drop(1) else all
            _ui.update { it.copy(digits = digits.take(PhoneVerifyUi.US_DIGITS), error = null, callOnly = false) }
        }

        fun typeCode(typed: String) {
            if (_ui.value.checking) return
            val code = typed.filter(Char::isDigit).take(PhoneVerifyUi.CODE_LENGTH)
            val whole = code.length == PhoneVerifyUi.CODE_LENGTH && code != _ui.value.code
            _ui.update { it.copy(code = code, error = null) }
            if (whole) check()
        }

        /** Back to the number, kept as typed. */
        fun changeNumber() {
            job?.cancel()
            // The same number still waits as long as it did; a corrected one waits for nothing.
            _ui.update { PhoneVerifyUi(digits = it.digits, resendAt = it.resendAt, heldDigits = it.heldDigits) }
        }

        fun send(channel: String) {
            val ui = _ui.value
            if (!ui.canSend || SystemClock.elapsedRealtime() < ui.sendAt) return
            val askedAt = SystemClock.elapsedRealtime()
            _ui.update { it.copy(sending = channel, error = null) }
            job =
                viewModelScope.launch {
                    when (val result = phones.start(e164(ui.digits), channel)) {
                        is NetworkResult.Success ->
                            _ui.update {
                                it.copy(
                                    codeSent = true,
                                    channel = channel,
                                    code = "",
                                    sending = null,
                                    resendAt = SystemClock.elapsedRealtime() + RESEND_MS,
                                    heldDigits = it.digits,
                                    firstSentAtMs = if (it.codeSent && it.firstSentAtMs > 0L) it.firstSentAtMs else askedAt,
                                )
                            }
                        is NetworkResult.Failure -> notSent(result.error)
                    }
                }
        }

        private fun notSent(error: NetworkError) {
            val problem = error.commerceProblem(SEND_FAILED)
            val held = heldUntil(problem)
            _ui.update {
                it.copy(
                    sending = null,
                    callOnly = it.callOnly || problem.code == SMS_UNSUPPORTED,
                    error = if (error == NetworkError.NotFound) OFF else problem.message,
                    resendAt = held ?: it.resendAt,
                    // RATE_LIMITED holds the account/IP, not just this number.
                    heldDigits = if (held != null) it.digits.takeUnless { problem.code == RATE_LIMITED } else it.heldDigits,
                )
            }
        }

        fun check() {
            val ui = _ui.value
            if (!ui.canCheck) return
            _ui.update { it.copy(checking = true, error = null) }
            job =
                viewModelScope.launch {
                    when (val result = phones.verify(e164(ui.digits), ui.code)) {
                        // It stays busy: whoever opened the sheet closes it now.
                        is NetworkResult.Success ->
                            if (result.data.verified == true) {
                                _verified.emit(Unit)
                            } else {
                                _ui.update { it.copy(checking = false, code = "", error = WRONG_CODE) }
                            }
                        is NetworkResult.Failure ->
                            if (mayHavePassed(result.error) &&
                                phones.provenEndingIn(ui.digits.takeLast(LAST_FOUR), ui.firstSentAtMs)
                            ) {
                                _verified.emit(Unit)
                            } else {
                                notVerified(result.error)
                            }
                    }
                }
        }

        /** No answer came, or the code is used up: the server may have taken it all the same. */
        private fun mayHavePassed(error: NetworkError): Boolean {
            val problem = error.commerceProblem(WRONG_CODE)
            return problem.mayPassLater || problem.code == CODE_EXPIRED
        }

        private fun notVerified(error: NetworkError) {
            val problem = error.commerceProblem(WRONG_CODE)
            val held = heldUntil(problem)
            _ui.update {
                it.copy(
                    checking = false,
                    // A code the server couldn't be asked about may still be right.
                    code = if (problem.mayPassLater) it.code else "",
                    error = if (error == NetworkError.NotFound) OFF else problem.message,
                    // An expired code can be asked for again at once (unless globally rate-limited); a stopped one waits.
                    resendAt = held ?: if (problem.code == CODE_EXPIRED && it.heldDigits != null) 0L else it.resendAt,
                    heldDigits = if (held != null) it.digits.takeUnless { problem.code == RATE_LIMITED } else it.heldDigits,
                )
            }
        }

        private fun heldUntil(problem: CommerceProblem): Long? = problem.retryAfterSeconds?.let { SystemClock.elapsedRealtime() + it * MS }

        private fun e164(digits: String): String = "+1$digits"

        private companion object {
            const val RESEND_MS = 30_000L
            const val LAST_FOUR = 4
            const val SMS_UNSUPPORTED = "SMS_UNSUPPORTED"
            const val CODE_EXPIRED = "CODE_EXPIRED"
            const val RATE_LIMITED = "RATE_LIMITED"
            const val MS = 1000L
            const val WRONG_CODE = "That code didn't match. Check it and try again."
            const val SEND_FAILED = "We couldn't send a code. Check the number and try again."
            const val OFF = "We can't verify phones right now. Please try again later."
        }
    }
