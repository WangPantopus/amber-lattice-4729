@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.ManageActions
import app.pantopus.android.data.api.models.scheduling.ManageBookingDetail
import app.pantopus.android.data.api.models.scheduling.ManageBookingResponse
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.cancelRefund
import app.pantopus.android.ui.screens.scheduling.invitee.customer.LinkNewTime
import app.pantopus.android.ui.screens.scheduling.payments.CancellationRefundPolicyViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/**
 * A6 — D4 Manage your booking. Loads the token-authed manage view (status +
 * actions + payment), then offers reschedule / cancel as local sheets gated by
 * the server-computed `actions` (cutoff/policy). Token not-found / expired
 * surfaces the TokenAccept-style error state; mutations refetch on success and
 * route a 409 reschedule conflict through the shared `ConflictAlternativesSheet`.
 */
@HiltViewModel
class ManageBookingViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        savedStateHandle: SavedStateHandle,
        private val auth: AuthRepository? = null,
        private val quotes: BusinessQuotesRepository? = null,
        network: NetworkMonitor? = null,
    ) : ViewModel() {
        private val token: String = savedStateHandle.get<String>(SchedulingRoutes.ARG_MANAGE_TOKEN).orEmpty()

        private val _state = MutableStateFlow<ManageBookingUiState>(ManageBookingUiState.Loading)
        val state: StateFlow<ManageBookingUiState> = _state.asStateFlow()

        /** Reschedule sheet — null when closed; non-null carries its slot/loading/conflict state. */
        private val _reschedule = MutableStateFlow<RescheduleSheetState?>(null)
        val reschedule: StateFlow<RescheduleSheetState?> = _reschedule.asStateFlow()

        /** Cancel sheet visibility + in-flight flag. */
        private val _cancel = MutableStateFlow<CancelSheetState?>(null)
        val cancel: StateFlow<CancelSheetState?> = _cancel.asStateFlow()

        private var started = false
        private var readJob: Job? = null
        private var retryJob: Job? = null

        /** A quote's visit that was dropped: the customer's "Cancel job & get refund" (Wave C follow-up 1). */
        val jobCancel = QuoteJobCancel(quotes, viewModelScope, onDone = ::refresh)

        /** A time the business suggested, to answer on this page. */
        internal val newTime =
            LinkNewTime(
                scope = viewModelScope,
                network = network,
                send = { startAt, accept -> repo.publicAnswerNewTime(token, startAt, accept) },
                onAnswer = ::readAfterNewTime,
            )
        private var last: ManageBookingResponse? = null

        fun start() {
            if (started) {
                refresh()
            } else {
                started = true
                load()
            }
        }

        fun load() {
            _state.value = ManageBookingUiState.Loading
            fetch()
        }

        /** Reads it again behind what shows. */
        fun refresh() {
            fetch()
        }

        /** Signed in, it's read as that person: the address they gave is only for them. */
        private suspend fun readBooking(): NetworkResult<ManageBookingResponse> =
            if (auth?.state?.value is AuthRepository.State.SignedIn) {
                repo.getManageBookingSignedIn(token)
            } else {
                repo.publicGetManageBooking(token)
            }

        private fun fetch() {
            if (token.isBlank()) {
                _state.value = ManageBookingUiState.Expired
                return
            }
            // An earlier read still on its way can't put what it says over this one's: it may be from before a payment.
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    when (val result = readBooking()) {
                        is NetworkResult.Success -> show(result.data)
                        is NetworkResult.Failure -> {
                            when (errors.decode(result.error, notFoundAs = SchedulingError.Expired)) {
                                is SchedulingError.Expired, is SchedulingError.Unavailable -> _state.value = ManageBookingUiState.Expired
                                // What is on screen stays there when it can't be read again.
                                is SchedulingError.Generic ->
                                    if (_state.value !is ManageBookingUiState.Loaded) {
                                        _state.value = ManageBookingUiState.Error("We couldn't load this booking. Please try again.")
                                    }
                                else -> _state.value = ManageBookingUiState.Expired
                            }
                        }
                    }
                }
        }

        private fun show(response: ManageBookingResponse) {
            last = response
            newTime.show(response.booking)
            _state.value = ManageBookingUiState.Loaded(map(response))
        }

        /** How it stands after an answer, also when the page can't be read again; false: it couldn't. */
        private suspend fun readAfterNewTime(now: ManageBookingDetail?): Boolean {
            // One that was on its way would bring the old time back.
            readJob?.cancel()
            if (now != null) last?.let { show(it.copy(booking = it.booking.answered(now))) }
            val read = readBooking() as? NetworkResult.Success ?: return false
            show(read.data)
            return true
        }

        // ─── Reschedule ───────────────────────────────────────────────────────

        fun openReschedule() {
            val loaded = _state.value as? ManageBookingUiState.Loaded ?: return
            if (!loaded.data.canReschedule) return
            _reschedule.value = RescheduleSheetState(loading = true)
            viewModelScope.launch {
                val tz = ConfirmUtils.deviceTimezone()
                val from = Instant.now().toString()
                val to = Instant.now().plusSeconds(SLOT_WINDOW_SECONDS).toString()
                when (val r = repo.publicGetManageSlots(token, from = from, to = to, tz = tz)) {
                    is NetworkResult.Success -> _reschedule.update { it?.copy(loading = false, slots = r.data.slots, tz = tz) }
                    is NetworkResult.Failure -> _reschedule.update { it?.copy(loading = false, slots = emptyList(), tz = tz) }
                }
            }
        }

        fun dismissReschedule() {
            _reschedule.value = null
        }

        fun confirmReschedule(startUtc: String) {
            val current = _reschedule.value ?: return
            _reschedule.value = current.copy(submitting = true, conflict = null, errorMessage = null)
            viewModelScope.launch {
                when (val r = repo.publicReschedule(token, startUtc)) {
                    is NetworkResult.Success -> {
                        _reschedule.value = null
                        refresh()
                    }
                    is NetworkResult.Failure ->
                        when (val decoded = errors.decode(r.error)) {
                            // The answer names no other times, so the one refused leaves those that were offered.
                            is SchedulingError.Conflict ->
                                _reschedule.update {
                                    val left = it?.slots.orEmpty().filterNot { slot -> slot.start == startUtc }
                                    it?.copy(submitting = false, conflict = decoded, slots = left)
                                }
                            is SchedulingError.Generic ->
                                _reschedule.update {
                                    it?.copy(
                                        submitting = false,
                                        errorMessage = decoded.message,
                                    )
                                }
                            else ->
                                _reschedule.update {
                                    it?.copy(
                                        submitting = false,
                                        errorMessage = "Couldn't reschedule. Please try again.",
                                    )
                                }
                        }
                }
            }
        }

        // ─── Cancel ─────────────────────────────────────────────────────────--

        fun openCancel() {
            val loaded = _state.value as? ManageBookingUiState.Loaded ?: return
            if (!loaded.data.canCancel) return
            _cancel.value = CancelSheetState()
        }

        fun dismissCancel() {
            _cancel.value = null
        }

        /** Cancelling what is cancelled or declined only tries its refund again; then it is read for how that stands. */
        fun retryRefund() {
            if (retryJob?.isActive == true) return
            retryJob =
                viewModelScope.launch {
                    repo.publicCancel(token, null)
                    refresh()
                }
        }

        fun confirmCancel(reason: String?) {
            val current = _cancel.value ?: return
            _cancel.value = current.copy(submitting = true)
            viewModelScope.launch {
                when (val r = repo.publicCancel(token, reason?.ifBlank { null })) {
                    is NetworkResult.Success -> {
                        _cancel.value = null
                        refresh()
                    }
                    is NetworkResult.Failure -> {
                        // Why it was refused, in the server's words: the visit may have started.
                        val why = (errors.decode(r.error) as? SchedulingError.Generic)?.message
                        _cancel.update { it?.copy(submitting = false, errorMessage = why ?: "Couldn't cancel. Please try again.") }
                    }
                }
            }
        }

        // ─── Mapping ────────────────────────────────────────────────────────--

        private fun map(response: ManageBookingResponse): ManageBookingData {
            val booking = response.booking
            val et = response.eventType
            val page = response.page
            val actions = response.actions ?: ManageActions()
            val tz =
                booking.inviteeTimezone?.takeIf { it.isNotBlank() }
                    ?: page?.timezone?.takeIf { it.isNotBlank() }
                    ?: ConfirmUtils.deviceTimezone()
            val status = resolveStatus(booking.status, booking.endAt)
            val isActive = status == ManageStatus.Confirmed || status == ManageStatus.Pending
            val canReschedule = isActive && (actions.canReschedule == true) && (actions.inviteeRescheduleAllowed != false)
            val canCancel = isActive && (actions.canCancel == true) && (actions.inviteeCancelAllowed != false)
            val location =
                ConfirmUtils.placeLabel(
                    page?.ownerType,
                    response.whereText,
                    booking.locationMode ?: et?.locationMode,
                    booking.locationDetail ?: et?.locationDetail,
                )
            return ManageBookingData(
                token = token,
                status = status,
                eventName = et?.name ?: "Your booking",
                hostName = page?.title?.takeIf { it.isNotBlank() } ?: "your host",
                ownerType = page?.ownerType ?: booking.policySnapshot?.get("owner_type") as? String,
                startUtc = booking.startAt,
                endUtc = booking.endAt,
                whenLabel = ConfirmUtils.formatSlotRange(booking.startAt.orEmpty(), booking.endAt, tz),
                tzLabel = ConfirmUtils.tzChipLabel(tz, booking.startAt),
                locationLabel = location?.label,
                locationSub = location?.sub,
                inviteeName = booking.inviteeName,
                cancelReason = booking.cancelReason?.takeIf { status == ManageStatus.Cancelled && it.isNotBlank() },
                declined = booking.status == "declined",
                cancelledMoneyText = cancelledMoneyText(response, status),
                canRetryRefund = canRetryRefund(response, status),
                cancellationPolicy = CancellationRefundPolicyViewModel.policySentence(page?.cancellationPolicy),
                pageSlug = page?.slug,
                canReschedule = canReschedule,
                canCancel = canCancel,
                windowClosed = isActive && !canReschedule && !canCancel,
                refundText = response.cancelRefund()?.text,
                moneyText = response.money?.text?.takeIf { it.isNotBlank() },
                bill = response.money?.payableBill,
                billText = response.money?.balanceText,
                payNowText = response.money?.payNowText?.takeIf { it.isNotBlank() },
                quoteJob = response.quoteJob?.toManageQuoteJob(),
                closed = response.readOnly == true,
            )
        }

        private fun cancelledMoneyText(
            response: ManageBookingResponse,
            status: ManageStatus,
        ): String? = response.cancellationPayment?.message?.takeIf { status == ManageStatus.Cancelled && it.isNotBlank() }

        private fun canRetryRefund(
            response: ManageBookingResponse,
            status: ManageStatus,
        ): Boolean = status == ManageStatus.Cancelled && response.cancellationPayment?.canRetry == true

        private fun resolveStatus(
            status: String?,
            endUtc: String?,
        ): ManageStatus =
            when {
                status == "cancelled" || status == "declined" -> ManageStatus.Cancelled
                ConfirmUtils.isPastBooking(status, endUtc) -> ManageStatus.Past
                status == "pending" -> ManageStatus.Pending
                else -> ManageStatus.Confirmed
            }

        private companion object {
            const val SLOT_WINDOW_SECONDS = 60L * 60 * 24 * 30
        }
    }

/** Local reschedule-sheet state (slots + selection + 409 conflict). */
data class RescheduleSheetState(
    val loading: Boolean = false,
    val submitting: Boolean = false,
    val slots: List<SlotDto> = emptyList(),
    val tz: String = "UTC",
    val conflict: SchedulingError.Conflict? = null,
    val errorMessage: String? = null,
)

/** Local cancel-sheet state. */
data class CancelSheetState(
    val submitting: Boolean = false,
    val errorMessage: String? = null,
)
