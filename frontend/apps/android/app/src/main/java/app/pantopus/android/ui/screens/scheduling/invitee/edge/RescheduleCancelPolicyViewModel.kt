@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.invitee.edge

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.ManageActions
import app.pantopus.android.data.api.models.scheduling.ManageBookingResponse
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling._shared.CancelRefund
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingTerminalState
import app.pantopus.android.ui.screens.scheduling._shared.cancelRefund
import app.pantopus.android.ui.screens.scheduling._shared.toBookedBusiness
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.ManageQuoteJob
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.QuoteJobCancel
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.toManageQuoteJob
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/**
 * D10 — Reschedule / Cancel cutoff & policy-blocked. The invitee's manage
 * surface read from `GET /api/public/booking/:token`. The policy mode is
 * computed from `actions` (deadlines + invitee permissions), `payment`, and the
 * booking status, so the screen states the exact rule and always offers a
 * fallback (it never dead-ends). Reschedule pulls open slots and `POST …
 * /reschedule` (409 → nearest open times); cancel reads the refund estimate and
 * `POST …/cancel`; host-proposed reschedules accept/decline.
 */
@HiltViewModel
class RescheduleCancelPolicyViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        private val auth: AuthRepository? = null,
        private val quotes: BusinessQuotesRepository? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow<ManageUiState>(ManageUiState.Loading)
        val state: StateFlow<ManageUiState> = _state.asStateFlow()

        private val _reschedule = MutableStateFlow<RescheduleSheetState>(RescheduleSheetState.Hidden)
        val reschedule: StateFlow<RescheduleSheetState> = _reschedule.asStateFlow()

        private val _cancel = MutableStateFlow<CancelSheetState>(CancelSheetState.Hidden)
        val cancel: StateFlow<CancelSheetState> = _cancel.asStateFlow()

        /** One-shot transient message. */
        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private var token: String = ""

        /** A quote's visit that was dropped: the customer's "Cancel job & get refund" (Wave C follow-up 1). */
        val jobCancel = QuoteJobCancel(quotes, viewModelScope, onDone = ::refresh)

        /** The read of the booking that is out; a later one takes its place, so an older answer never lands last. */
        private var readJob: Job? = null

        /** The times offered, for when the one picked turns out to be taken. */
        private var openSlots: List<SlotDto> = emptyList()
        private var zone: ZoneId = ZoneId.systemDefault()

        fun start(manageToken: String) {
            if (token == manageToken && _state.value !is ManageUiState.Loading) {
                refresh()
                return
            }
            token = manageToken
            load()
        }

        /** Reads it again behind what shows, which stays if it can't be read. */
        fun refresh() {
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    (readBooking() as? NetworkResult.Success)?.let { _state.value = mapLoaded(it.data) }
                }
        }

        /** Signed in, it's read as that person: the address they gave is only for them. */
        private suspend fun readBooking(): NetworkResult<ManageBookingResponse> =
            if (auth?.state?.value is AuthRepository.State.SignedIn) {
                repo.getManageBookingSignedIn(token)
            } else {
                repo.publicGetManageBooking(token)
            }

        fun load() {
            readJob?.cancel()
            _state.value = ManageUiState.Loading
            readJob =
                viewModelScope.launch {
                    _state.value =
                        when (val r = readBooking()) {
                            is NetworkResult.Success -> mapLoaded(r.data)
                            is NetworkResult.Failure -> {
                                when (val decoded = errors.decode(r.error, notFoundAs = SchedulingError.Expired)) {
                                    is SchedulingError.Generic -> ManageUiState.Error(decoded.message)
                                    else -> ManageUiState.Terminal(decoded.terminalOrExpired())
                                }
                            }
                        }
                }
        }

        private fun mapLoaded(data: ManageBookingResponse): ManageUiState {
            zone = data.booking.inviteeTimezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
            val status = data.booking.status?.lowercase()
            val view = data.toManageView(zone)
            // A cancelled one that says more than that (what was given back, a quote's job still on) shows it.
            terminalForStatus(status)?.takeIf { view.facts.isEmpty() && view.quoteJob == null }?.let { return ManageUiState.Terminal(it) }
            return ManageUiState.Loaded(view, computeMode(data.actions, status))
        }

        // ─── Reschedule ─────────────────────────────────────────────────────────

        fun openReschedule() {
            _reschedule.value = RescheduleSheetState.Loading
            viewModelScope.launch {
                val now = Instant.now()
                val from = now.toString()
                val to = now.plus(RESCHEDULE_WINDOW_DAYS, ChronoUnit.DAYS).toString()
                _reschedule.value =
                    when (val r = repo.publicGetManageSlots(token, from = from, to = to, tz = zone.id)) {
                        is NetworkResult.Success -> {
                            openSlots = r.data.slots
                            if (openSlots.isEmpty()) RescheduleSheetState.NoSlots else RescheduleSheetState.Slots(openSlots)
                        }
                        is NetworkResult.Failure -> RescheduleSheetState.Error("Couldn't load open times.")
                    }
            }
        }

        fun closeReschedule() {
            _reschedule.value = RescheduleSheetState.Hidden
        }

        fun confirmReschedule(slot: SlotDto) {
            _reschedule.value = RescheduleSheetState.Saving
            viewModelScope.launch {
                when (val r = repo.publicReschedule(token, slot.start)) {
                    is NetworkResult.Success -> {
                        _reschedule.value = RescheduleSheetState.Hidden
                        _toast.value = "Rescheduled."
                        load()
                    }
                    is NetworkResult.Failure ->
                        _reschedule.value =
                            when (val decoded = errors.decode(r.error)) {
                                is SchedulingError.Conflict -> {
                                    val open = decoded.alternatives.ifEmpty { openSlots.filterNot { it.start == slot.start } }
                                    if (open.isEmpty()) RescheduleSheetState.NoSlots else RescheduleSheetState.Conflict(open)
                                }
                                // Why it was refused, in the server's words.
                                is SchedulingError.Generic -> RescheduleSheetState.Error(decoded.message)
                                else -> RescheduleSheetState.Error("Couldn't save the new time — try again.")
                            }
                }
            }
        }

        // ─── Cancel ─────────────────────────────────────────────────────────────

        fun openCancel() {
            if (_state.value is ManageUiState.Loaded) _cancel.value = CancelSheetState.Confirm
        }

        fun closeCancel() {
            _cancel.value = CancelSheetState.Hidden
        }

        fun confirmCancel(reason: String?) {
            _cancel.value = CancelSheetState.Saving
            viewModelScope.launch {
                when (val r = repo.publicCancel(token, reason?.takeIf { it.isNotBlank() })) {
                    is NetworkResult.Success -> {
                        // A read from before the cancel says nothing true any more.
                        readJob?.cancel()
                        _state.value = cancelled()
                        _cancel.value = CancelSheetState.Hidden
                    }
                    is NetworkResult.Failure ->
                        // Why it was refused, in the server's words: the visit may have started.
                        _cancel.value =
                            CancelSheetState.Error(
                                (errors.decode(r.error) as? SchedulingError.Generic)?.message ?: "Couldn't cancel — try again.",
                            )
                }
            }
        }

        /** Cancelled, with what it says of the money; only that it was, when it can't be read again. */
        private suspend fun cancelled(): ManageUiState =
            (readBooking() as? NetworkResult.Success)
                ?.data
                ?.takeIf { terminalForStatus(it.booking.status?.lowercase()) != null }
                ?.let(::mapLoaded)
                ?: ManageUiState.Terminal(SchedulingTerminalState.Cancelled)

        // ─── Host-proposed reschedule ────────────────────────────────────────────

        fun acceptProposed() {
            viewModelScope.launch {
                when (repo.publicAcceptReschedule(token)) {
                    is NetworkResult.Success -> {
                        _toast.value = "New time confirmed."
                        load()
                    }
                    is NetworkResult.Failure -> _toast.value = "Couldn't accept the new time."
                }
            }
        }

        fun declineProposed() {
            viewModelScope.launch {
                when (repo.publicDeclineReschedule(token)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Proposed time declined."
                        load()
                    }
                    is NetworkResult.Failure -> _toast.value = "Couldn't decline the new time."
                }
            }
        }

        fun toastConsumed() {
            _toast.value = null
        }

        // ─── Mapping helpers ─────────────────────────────────────────────────────

        private fun computeMode(
            actions: ManageActions?,
            status: String?,
        ): ManagePolicyMode {
            if (status in OVER_STATUSES) return ManagePolicyMode.Over
            if (status in PROPOSED_STATUSES) return ManagePolicyMode.ProposedReschedule
            val rescheduleAllowed = actions?.inviteeRescheduleAllowed != false
            val cancelAllowed = actions?.inviteeCancelAllowed != false
            if (!rescheduleAllowed && !cancelAllowed) return ManagePolicyMode.NotOnline
            val canReschedule = actions?.canReschedule == true
            val canCancel = actions?.canCancel == true
            return when {
                canReschedule -> ManagePolicyMode.FreeToChange
                // Cancelling stays open until it starts.
                !canCancel -> ManagePolicyMode.TooLate
                else -> ManagePolicyMode.RescheduleClosed
            }
        }

        private fun terminalForStatus(status: String?): SchedulingTerminalState? =
            when (status) {
                "cancelled", "canceled" -> SchedulingTerminalState.Cancelled
                "declined" -> SchedulingTerminalState.Cancelled
                else -> null
            }

        private fun SchedulingError.terminalOrExpired(): SchedulingTerminalState =
            when (this) {
                is SchedulingError.Paused -> SchedulingTerminalState.Paused
                is SchedulingError.Unavailable -> SchedulingTerminalState.Unavailable
                is SchedulingError.Secret -> SchedulingTerminalState.Secret
                else -> SchedulingTerminalState.Expired
            }

        private fun ManageBookingResponse.toManageView(zone: ZoneId): ManageView {
            val freeCancelUntil = actions?.freeCancelUntil?.takeIf { parseInstant(it)?.isAfter(Instant.now()) == true }
            return ManageView(
                eventName = eventType?.name ?: "Your booking",
                hostLabel = page?.title ?: "Your host",
                pillar = pillarFor(page?.ownerType ?: booking.policySnapshot?.get("owner_type") as? String),
                whenLabel = formatWhenRange(booking.startAt, booking.endAt, zone),
                tzLabel = tzShortLabel(zone, parseInstant(booking.startAt) ?: Instant.now()),
                status = booking.status ?: "confirmed",
                canReschedule = actions?.canReschedule == true,
                canCancel = actions?.canCancel == true,
                rescheduleDeadlineLabel = formatDeadline(actions?.rescheduleDeadline, zone),
                freeCancelUntilLabel = formatDeadline(freeCancelUntil, zone),
                refund = cancelRefund(),
                startUtc = booking.startAt,
                endUtc = booking.endAt,
                location = whereText?.takeIf { it.isNotBlank() } ?: booking.locationDetail,
                facts =
                    listOfNotNull(whereText, money?.text, cancellationPayment?.message, cancelReason()).filter { it.isNotBlank() },
                timezone = booking.inviteeTimezone,
                proposedWhenLabel = booking.previousStartAt?.let { formatWhenRange(booking.startAt, booking.endAt, zone) },
                business = business?.toBookedBusiness(),
                bill = money?.payableBill,
                billText = money?.balanceText?.takeIf { it.isNotBlank() },
                payNowText = money?.payNowText?.takeIf { it.isNotBlank() },
                quoteJob = quoteJob?.toManageQuoteJob(),
                closed = readOnly == true,
            )
        }

        /** What was said when it was cancelled or turned down. */
        private fun ManageBookingResponse.cancelReason(): String? =
            booking.cancelReason
                ?.takeIf { it.isNotBlank() && terminalForStatus(booking.status?.lowercase()) != null }
                ?.let { "Reason: $it" }

        private fun pillarFor(ownerType: String?): SchedulingPillar =
            when (ownerType?.lowercase()) {
                "business" -> SchedulingPillar.Business
                "home" -> SchedulingPillar.Home
                else -> SchedulingPillar.Personal
            }

        private fun formatDeadline(
            utc: String?,
            zone: ZoneId,
        ): String? = formatWhenRange(utc, null, zone).takeIf { it.isNotBlank() && utc != null }

        private companion object {
            const val RESCHEDULE_WINDOW_DAYS = 30L
            val OVER_STATUSES = setOf("completed", "no_show", "cancelled", "canceled", "declined")
            val PROPOSED_STATUSES = setOf("reschedule_proposed", "proposed", "reschedule_pending")
        }
    }

/** The dominant policy state D10 renders one note-card + action set for. */
enum class ManagePolicyMode {
    /** It happened, or won't: there's nothing left to change. */
    Over,

    /** It can be moved, so what can be done is listed on the page. */
    FreeToChange,
    RescheduleClosed,

    /** It can be neither moved nor cancelled any more. */
    TooLate,
    NotOnline,
    ProposedReschedule,
}

/** The flattened manage-your-booking projection D10 renders. */
data class ManageView(
    val eventName: String,
    val hostLabel: String,
    val pillar: SchedulingPillar,
    val whenLabel: String,
    val tzLabel: String?,
    val status: String,
    val canReschedule: Boolean,
    val canCancel: Boolean,
    val rescheduleDeadlineLabel: String?,
    /** Null once it has passed. */
    val freeCancelUntilLabel: String?,
    /** What cancelling now gives back; null when no money comes into it. */
    val refund: CancelRefund?,
    val startUtc: String?,
    val endUtc: String?,
    val location: String?,
    /** A business's booking in the server's words (Wave C): where it is, and its money. */
    val facts: List<String> = emptyList(),
    val timezone: String?,
    val proposedWhenLabel: String?,
    /** A business's booking: who "Message Marlow & Co." writes to. */
    val business: BookedBusiness? = null,
    /** The bill they can pay now, and what it comes to. */
    val bill: String? = null,
    val billText: String? = null,
    /** It waits to be paid for, and this is what's paid now. */
    val payNowText: String? = null,
    /** A quote's visit: the job it belongs to, and the customer's Cancel job once the visit was dropped. */
    val quoteJob: ManageQuoteJob? = null,
    /** Read only: its link's time is up, and it's only there to read (Wave C follow-up 6). */
    val closed: Boolean = false,
)

sealed interface ManageUiState {
    data object Loading : ManageUiState

    data class Loaded(val view: ManageView, val mode: ManagePolicyMode) : ManageUiState

    data class Terminal(val state: SchedulingTerminalState) : ManageUiState

    data class Error(val message: String) : ManageUiState
}

sealed interface RescheduleSheetState {
    data object Hidden : RescheduleSheetState

    data object Loading : RescheduleSheetState

    data class Slots(val slots: List<SlotDto>) : RescheduleSheetState

    data object NoSlots : RescheduleSheetState

    data object Saving : RescheduleSheetState

    data class Conflict(val alternatives: List<SlotDto>) : RescheduleSheetState

    data class Error(val message: String) : RescheduleSheetState
}

sealed interface CancelSheetState {
    data object Hidden : CancelSheetState

    data object Confirm : CancelSheetState

    data object Saving : CancelSheetState

    data class Error(val message: String) : CancelSheetState
}
