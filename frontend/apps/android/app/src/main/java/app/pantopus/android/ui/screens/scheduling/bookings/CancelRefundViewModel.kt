@file:Suppress("PackageNaming", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.CancelChoiceDto
import app.pantopus.android.data.api.models.scheduling.CancellationPaymentDto
import app.pantopus.android.data.api.models.scheduling.ReviewedBooking
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The three refund presets the E5 refund section offers (frames 2–4). */
enum class RefundPreset(val label: String) {
    Full("Full"),
    Partial("Partial"),
    PerPolicy("Per policy"),
}

/** The E5 cancel sheet state (null = hidden). */
data class CancelSheetUiState(
    val pillar: SchedulingPillar,
    val summary: String,
    val reasons: List<String>,
    val selectedReason: String? = null,
    val otherText: String = "",
    val note: String = "",
    val showRefund: Boolean = false,
    val refundPreset: RefundPreset = RefundPreset.Full,
    val creditRedeemed: Boolean = false,
    val restoreCredit: Boolean = true,
    val submitting: Boolean = false,
    val errorMessage: String? = null,
    val refundFailed: Boolean = false,
    // Terminal frames (5 confirmation · 8 already-cancelled, read-only).
    val succeeded: Boolean = false,
    val alreadyCancelled: Boolean = false,
    val refundOutcomeIssued: Boolean = false,
    /** Said in place of the usual line once it's cancelled: the money isn't back yet, or wasn't taken. */
    val moneyNote: String? = null,
    /** The refund is still on its way: "Try again" under [moneyNote] asks again (decision 10, Dec 8). */
    val canRetryRefund: Boolean = false,
    /** What "Contact Pantopus support" in [moneyNote] opens. */
    val supportUrl: String? = null,
    /**
     * A quote's visit is never cancelled alone (decision 1, Dec 8): Cancel offers the server's two choices, and the one
     * picked goes back as the cancel's `intent`.
     */
    val choices: List<CancelChoiceDto> = emptyList(),
    val selectedChoice: String? = null,
    /** What "Contact Pantopus support" in [errorMessage] opens. */
    val errorSupportUrl: String? = null,
) {
    /** The choice that was picked, once it went through. */
    val chosen: CancelChoiceDto?
        get() = choices.firstOrNull { it.key == selectedChoice }

    /** Per-preset policy explainer under the refund money rows (frames 2–4). Mirrors iOS. */
    val refundPolicyCopy: String
        get() =
            when (refundPreset) {
                RefundPreset.Full -> "You're within the free-cancellation window — full refund"
                RefundPreset.Partial -> "A partial refund applies per your cancellation policy"
                RefundPreset.PerPolicy ->
                    "Within 24h of start — 50% refund per your cancellation policy"
            }
}

/** Cancel reasons offered by the E5 sheet (last is free-text "Other"). */
val CANCEL_REASONS: List<String> =
    listOf("Changed plans", "Emergency", "Found someone else", "Other")

/**
 * E5 Cancel & Refund sheet. `POST /bookings/:id/cancel` applies the refund
 * server-side per the event type's policy (the host can't pick an amount). The
 * refund card is gated behind [SchedulingFeatureFlags] + a present payment, and
 * stays informational (no fabricated amount — the host-side API returns no
 * pre-cancel estimate). 409 `PAST_DEADLINE` surfaces inline; `REFUND_FAILED`
 * flips to a retry. On success it sets [committed] so the detail refetches.
 */
@HiltViewModel
class CancelRefundViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        private val flags: SchedulingFeatureFlags,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val bookingId: String =
            savedStateHandle.get<String>(
                SchedulingRoutes.ARG_BOOKING_ID,
            ).orEmpty()

        private val _state = MutableStateFlow<CancelSheetUiState?>(null)
        val state: StateFlow<CancelSheetUiState?> = _state.asStateFlow()

        private val _committed = MutableStateFlow(false)
        val committed: StateFlow<Boolean> = _committed.asStateFlow()

        private val _notice = MutableStateFlow<String?>(null)

        /** Something to say once the sheet has closed: the booking had changed before this, and wasn't cancelled. */
        val notice: StateFlow<String?> = _notice.asStateFlow()

        private var owner: SchedulingOwner = SchedulingOwner.Personal

        /** The booking the sheet was opened on: one somebody moved meanwhile isn't cancelled on this yes. */
        private var reviewed: ReviewedBooking? = null

        fun open(
            owner: SchedulingOwner,
            pillar: SchedulingPillar,
            summary: String,
            hasPayment: Boolean,
            creditRedeemed: Boolean = false,
            alreadyCancelled: Boolean = false,
            refundIssued: Boolean = false,
            choices: List<CancelChoiceDto> = emptyList(),
            reviewed: ReviewedBooking? = null,
        ) {
            this.owner = owner
            this.reviewed = reviewed
            val paid = hasPayment && flags.paidSchedulingEnabled
            val credit = creditRedeemed && flags.paidSchedulingEnabled
            _state.value =
                CancelSheetUiState(
                    pillar = pillar,
                    summary = summary,
                    reasons = CANCEL_REASONS,
                    // The money refund section (frames 2–4) and the credit-restore
                    // switch (frame 5) are mutually exclusive — a credit booking
                    // takes the switch instead.
                    showRefund = paid && !credit,
                    creditRedeemed = credit,
                    alreadyCancelled = alreadyCancelled,
                    refundOutcomeIssued = paid && refundIssued,
                    choices = choices,
                )
        }

        /** Picks one of a quote's visit's choices; one the server drew off can't be picked. */
        fun selectChoice(key: String) {
            if (_state.value?.choices?.firstOrNull { it.key == key }?.available == false) return
            _state.update { it?.copy(selectedChoice = key, errorMessage = null, errorSupportUrl = null) }
        }

        /**
         * Closes the sheet. Closed by the person (Back, a swipe) after the booking was cancelled, the page is read again,
         * as with Done; the page's own clean-up closes it during a read it is already making.
         */
        fun dismiss(byPerson: Boolean = false) {
            val cancelled = _state.value?.let { it.succeeded || it.alreadyCancelled } == true
            _state.value = null
            if (byPerson && cancelled) _committed.value = true
        }

        fun committedConsumed() {
            _committed.value = false
        }

        fun noticeConsumed() {
            _notice.value = null
        }

        fun selectReason(reason: String) {
            _state.update { it?.copy(selectedReason = reason, errorMessage = null) }
        }

        fun setOther(value: String) {
            _state.update { it?.copy(otherText = value) }
        }

        fun setNote(value: String) {
            _state.update { it?.copy(note = value) }
        }

        fun selectPreset(preset: RefundPreset) {
            _state.update { it?.copy(refundPreset = preset) }
        }

        fun toggleRestoreCredit() {
            _state.update { it?.copy(restoreCredit = !it.restoreCredit) }
        }

        /** Frame 5/8 terminal "Done" — close the sheet and let the detail refetch. */
        fun done() {
            _state.value = null
            _committed.value = true
        }

        fun confirm() {
            val current = _state.value ?: return
            if (current.choices.isNotEmpty() && current.chosen == null) return
            _state.update { it?.copy(submitting = true, errorMessage = null, errorSupportUrl = null) }
            val reason = composeReason(current)
            viewModelScope.launch {
                when (val r = repo.cancelBooking(owner, bookingId, reason, current.selectedChoice, reviewed)) {
                    is NetworkResult.Success -> {
                        // Only the server knows what became of the money: a refund can still be on its way.
                        val money = r.data.booking.cancellationPayment
                        // The sheet was closed while this was on its way: the page still reads the cancelled booking.
                        if (_state.value == null) _committed.value = true
                        // Design frame 5/8: re-render to the read-only confirmation
                        // (circle-slash + outcome copy + ghost Done) rather than
                        // dismiss immediately; Done then commits the refetch.
                        _state.update {
                            it?.copy(
                                submitting = false,
                                succeeded = true,
                                errorMessage = null,
                            )?.withMoney(money)
                        }
                    }
                    is NetworkResult.Failure -> applyError(r.error)
                }
            }
        }

        /** "Try again" under a refund still on its way: cancelling what is cancelled only tries its refund again. */
        fun retryRefund() {
            val current = _state.value ?: return
            if (current.submitting) return
            _state.update { it?.copy(submitting = true, errorMessage = null) }
            viewModelScope.launch {
                // On a quote's visit, with the choice that was picked (contract section 6).
                when (val r = repo.cancelBooking(owner, bookingId, null, current.selectedChoice)) {
                    is NetworkResult.Success ->
                        _state.update { it?.copy(submitting = false)?.withMoney(r.data.booking.cancellationPayment) }
                    is NetworkResult.Failure -> _state.update { it?.copy(submitting = false, errorMessage = RETRY_FAILED) }
                }
            }
        }

        /** What came of the money: the business's own sentence from the server where it gives one. */
        private fun CancelSheetUiState.withMoney(money: CancellationPaymentDto?): CancelSheetUiState =
            copy(
                refundOutcomeIssued = showRefund && (money == null || money.wentBack()),
                moneyNote = money?.businessMessage?.takeIf { it.isNotBlank() } ?: money?.saidToWhoCancelled(),
                canRetryRefund = money?.canRetry == true,
                supportUrl = money?.supportUrl?.takeIf { it.isNotBlank() },
            )

        private fun CancellationPaymentDto.wentBack(): Boolean = status == MONEY_DONE && operation != MONEY_RELEASE

        /** What the person who cancelled reads when the money isn't simply back; null leaves the usual line. */
        private fun CancellationPaymentDto.saidToWhoCancelled(): String? =
            when (status) {
                MONEY_DONE -> NOT_CHARGED.takeIf { operation == MONEY_RELEASE }
                "pending" -> if (operation == MONEY_RELEASE) HOLD_NOT_OFF_YET else REFUND_NOT_SENT_YET
                "needs_review" -> PAYMENT_PROBLEM
                "unavailable" -> PAYMENT_UNREAD
                else -> null
            }

        private fun composeReason(state: CancelSheetUiState): String? {
            val base =
                if (state.selectedReason == "Other") {
                    state.otherText.ifBlank {
                        "Other"
                    }
                } else {
                    state.selectedReason
                }
            val parts =
                listOfNotNull(
                    base?.takeIf { it.isNotBlank() },
                    state.note.takeIf { it.isNotBlank() },
                )
            return parts.joinToString(" — ").ifBlank { null }
        }

        private fun applyError(error: NetworkError) {
            val changed = errors.bookingChanged(error)
            if (changed != null) {
                _notice.value = changed
                done()
                return
            }
            when (val decoded = errors.decode(error)) {
                is SchedulingError.Generic ->
                    when (decoded.code) {
                        "PAST_DEADLINE" ->
                            _state.update {
                                it?.copy(
                                    submitting = false,
                                    errorMessage = "This is past the cancellation deadline.",
                                )
                            }
                        "REFUND_FAILED" ->
                            _state.update {
                                it?.copy(
                                    submitting = false,
                                    refundFailed = true,
                                    errorMessage = "Refund couldn't be processed — try again or contact support.",
                                )
                            }
                        // A quote's visit cancelled without a choice (the booking was read without one): the server's
                        // sentence, and its two choices to pick from.
                        QUOTE_VISIT_CHOICE ->
                            _state.update {
                                it?.copy(
                                    submitting = false,
                                    choices = decoded.cancelChoices.filter { c -> c.key.isNotBlank() && !c.label.isNullOrBlank() },
                                    selectedChoice = null,
                                    errorMessage = decoded.message,
                                )
                            }
                        "ALREADY_CANCELLED" ->
                            // Design frame 8: flip to the read-only already-cancelled
                            // terminal instead of silently dismissing.
                            _state.update {
                                it?.copy(
                                    submitting = false,
                                    alreadyCancelled = true,
                                    errorMessage = null,
                                )
                            }
                        else ->
                            _state.update {
                                // A quote's visit: the server says why, as it says it (a refund on its way, paid in full…).
                                val ours = it?.choices.isNullOrEmpty()
                                it?.copy(
                                    submitting = false,
                                    errorMessage = if (ours) "Couldn't cancel — try again." else decoded.message,
                                    errorSupportUrl = decoded.supportUrl.takeUnless { ours },
                                )
                            }
                    }
                else ->
                    _state.update {
                        // A quote's visit: a role that may not cancel the job is told so in the server's sentence.
                        val said = (error as? NetworkError.Forbidden)?.reason?.takeIf { _ -> !it?.choices.isNullOrEmpty() }
                        it?.copy(submitting = false, errorMessage = said ?: "Couldn't cancel — try again.")
                    }
            }
        }

        private companion object {
            const val MONEY_DONE = "succeeded"
            const val MONEY_RELEASE = "release"
            const val NOT_CHARGED = "The card wasn't charged."
            const val REFUND_NOT_SENT_YET = "The refund hasn't gone through yet. We'll keep trying."
            const val HOLD_NOT_OFF_YET = "The hold on the card hasn't come off yet. We'll keep trying."
            const val PAYMENT_PROBLEM = "There's a problem with this booking's payment. Contact Pantopus support."
            const val PAYMENT_UNREAD = "We couldn't check its payment just now. Open the booking again in a moment."
            const val RETRY_FAILED = "Couldn't try again. Check your connection and try again."
            const val QUOTE_VISIT_CHOICE = "QUOTE_VISIT_CHOICE"
        }
    }
