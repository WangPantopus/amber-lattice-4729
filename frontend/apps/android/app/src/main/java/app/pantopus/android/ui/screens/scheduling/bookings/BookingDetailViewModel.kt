@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.scheduling.CollectBalanceRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling.bookings_extra.NoShowSheetState
import app.pantopus.android.ui.screens.scheduling.bookings_extra.NoShowTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/**
 * E2 Booking detail. Loads `GET /bookings/:id` for the owner stashed by the
 * inbox ([BookingsOwnerRelay], persisted in `SavedStateHandle` so it survives
 * process death), renders the lifecycle (confirmed/pending/cancelled/no-show),
 * and drives the local E3 Approve/Decline sheet. Reschedule (E4) and Cancel
 * (E5) are their own view-models, opened from this screen with the loaded
 * owner + booking facts; on commit the screen calls [refresh].
 */
@HiltViewModel
class BookingDetailViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        private val auth: AuthRepository,
        ownerRelay: BookingsOwnerRelay,
        private val savedStateHandle: SavedStateHandle,
        private val team: BusinessTeamRepository? = null,
        private val chats: ChatRepository? = null,
    ) : ViewModel() {
        private val bookingId: String =
            savedStateHandle.get<String>(
                SchedulingRoutes.ARG_BOOKING_ID,
            ).orEmpty()

        private val owner: SchedulingOwner =
            run {
                val persisted = savedStateHandle.get<String>(OWNER_TOKEN_KEY)
                // A notification link names its owner in the route (`ownerKind`/`ownerId`);
                // the inbox hands it over through the relay.
                val routeOwnerKind = savedStateHandle.get<String>(SchedulingRoutes.ARG_OWNER_KIND)
                val resolved =
                    when {
                        persisted != null -> ownerFromToken(persisted)
                        !routeOwnerKind.isNullOrBlank() ->
                            SchedulingOwner.fromRoute(routeOwnerKind, savedStateHandle[SchedulingRoutes.ARG_OWNER_ID])
                        else -> ownerRelay.consume() ?: SchedulingOwner.Personal
                    }
                savedStateHandle[OWNER_TOKEN_KEY] = resolved.toToken()
                resolved
            }

        /** The business whose booking this is; empty for a personal or home one. */
        val businessId: String get() = (owner as? SchedulingOwner.Business)?.businessUserId.orEmpty()

        private val _state = MutableStateFlow<BookingDetailUiState>(BookingDetailUiState.Loading)
        val state: StateFlow<BookingDetailUiState> = _state.asStateFlow()

        private val _approveDecline = MutableStateFlow<ApproveDeclineSheetState?>(null)
        val approveDecline: StateFlow<ApproveDeclineSheetState?> = _approveDecline.asStateFlow()

        private val _noShow = MutableStateFlow<NoShowSheetState?>(null)

        /** Asks before the customer is marked as not having come. */
        val noShow: StateFlow<NoShowSheetState?> = _noShow.asStateFlow()

        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private var started = false
        private var generation = 0L
        private var readJob: Job? = null
        private var rsvpJob: Job? = null
        private val _rsvp = MutableStateFlow(BookingRsvpUiState())
        val rsvp: StateFlow<BookingRsvpUiState> = _rsvp.asStateFlow()

        private fun actorId(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        init {
            viewModelScope.launch {
                auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged().collect {
                        if (started) fetch()
                    }
            }
        }

        fun start() {
            if (started) {
                refresh()
            } else {
                started = true
                load()
            }
        }

        fun load() {
            _state.value = BookingDetailUiState.Loading
            fetch()
        }

        fun refresh() = fetch()

        private fun fetch() {
            generation += 1
            val requestGeneration = generation
            val actor = actorId()
            readJob?.cancel()
            rsvpJob?.cancel()
            _rsvp.value = BookingRsvpUiState()
            _approveDecline.value = null
            _noShow.value = null
            _collectAsk.value = null
            // A refresh may revoke owner/participant access. Never retain privileged content.
            _state.value = BookingDetailUiState.Loading
            if (bookingId.isBlank()) {
                _state.value = BookingDetailUiState.Error("We couldn't find this booking.")
                return
            }
            if (actor == null) {
                _state.value = BookingDetailUiState.Error("Sign in to view this booking.")
                return
            }
            readJob =
                viewModelScope.launch {
                    val writes = async { mayAtBusiness(BusinessPermission.INBOX_REPLY) }
                    val result = repo.getBooking(owner, bookingId)
                    if (generation != requestGeneration || actorId() != actor) return@launch
                    when (result) {
                        is NetworkResult.Success -> {
                            val read = result.data.toDetailData(owner)
                            val data =
                                read.copy(
                                    requesterUserId = read.requesterUserId.takeIf { writes.await() },
                                    canBookAgain = read.isOver && businessId.isNotEmpty() && mayAtBusiness(BOOKINGS_MANAGE),
                                    assignedName = read.assignedName ?: assignedNames[read.assignedUserId],
                                )
                            if (generation != requestGeneration || actorId() != actor) return@launch
                            _state.value = BookingDetailUiState.Loaded(data)
                            nameAssigned(data)
                        }
                        is NetworkResult.Failure ->
                            _state.value =
                                when (errors.decode(result.error)) {
                                    is SchedulingError.Secret ->
                                        BookingDetailUiState.Error(
                                            "You don't have access to this booking.",
                                        )
                                    else ->
                                        BookingDetailUiState.Error(
                                            "We couldn't load this booking. Check your connection and try again.",
                                        )
                                }
                    }
                }
        }

        /** The names already put to who goes to this booking, so one stays where it is when the booking is read again. */
        private val assignedNames = mutableMapOf<String?, String>()

        /** What this person may do for the business; null until it was read. */
        private var access: BusinessAccessDto? = null

        /**
         * Whether this person may do this for the business: Rebook, and Message. A business's team member writes as the business, which the server allows
         * whoever may answer in its inbox (utils/businessPermissions.js, canReplyInInbox). The access answer lists
         * `inbox.reply` for the roles that may, and not for someone the owner took it from, so that one name is read.
         * Read once; while it can't be read the buttons stay, and the server answers.
         */
        private suspend fun mayAtBusiness(permission: String): Boolean {
            if (businessId.isEmpty()) return true
            val known = access ?: (team?.access(businessId) as? NetworkResult.Success)?.data?.also { access = it }
            return known?.allows(permission) != false
        }

        /** Puts a name to who goes to a business's booking; someone who can't read the team isn't shown one. */
        private suspend fun nameAssigned(data: BookingDetailData) {
            val userId = data.assignedUserId ?: return
            if (businessId.isEmpty() || data.assignedName != null) return
            val members = (team?.members(businessId) as? NetworkResult.Success)?.data?.members.orEmpty()
            val user = members.firstOrNull { it.user?.id == userId }?.user ?: return
            val name = user.name?.takeIf { it.isNotBlank() } ?: user.username ?: return
            assignedNames[userId] = name
            _state.update { now ->
                val shown = (now as? BookingDetailUiState.Loaded)?.data?.takeIf { it.id == data.id }
                if (shown == null) now else BookingDetailUiState.Loaded(shown.copy(assignedName = name))
            }
        }

        fun respond(status: String) {
            val data = loaded() ?: return
            if (data.participant?.isRequired == null || !data.isActive || _rsvp.value.busy) return
            val actor = actorId() ?: return
            val requestGeneration = generation
            _rsvp.value = BookingRsvpUiState(busy = true)
            rsvpJob =
                viewModelScope.launch {
                    val result = repo.rsvpBooking(owner, bookingId, status)
                    if (generation != requestGeneration || actorId() != actor) return@launch
                    when (result) {
                        is NetworkResult.Success -> fetch()
                        is NetworkResult.Failure -> {
                            if (errors.decode(result.error) is SchedulingError.Secret) {
                                fetch()
                            } else {
                                _rsvp.value = BookingRsvpUiState(error = "Couldn't save your response. Try again.")
                            }
                        }
                    }
                }
        }

        fun toastConsumed() {
            _toast.value = null
        }

        /** The resolved owner + the loaded booking, for opening the reschedule / cancel sheets. */
        fun loaded(): BookingDetailData? = (_state.value as? BookingDetailUiState.Loaded)?.data

        // ─── E3 Approve / Decline sheet ───────────────────────────────────────

        fun openApprove() {
            sheetFor()?.let { _approveDecline.value = it.copy(declineExpanded = false) }
        }

        fun openDecline() {
            sheetFor()?.let { _approveDecline.value = it.copy(declineExpanded = true) }
        }

        private fun sheetFor(): ApproveDeclineSheetState? {
            val data = loaded() ?: return null
            if (data.participant != null) return null
            return ApproveDeclineSheetState(
                pillar = data.pillar,
                requesterName = data.requesterName,
                requesterInitials = data.requesterInitials,
                requesterSub = data.requesterSub,
                slotLabel = data.whenRange,
                intakeCount = data.intakeAnswers.size,
                hasConflict = data.hasConflict,
            )
        }

        fun expandDecline() {
            _approveDecline.update { it?.copy(declineExpanded = true) }
        }

        fun selectReason(reason: String) {
            _approveDecline.update { it?.copy(selectedReason = reason) }
        }

        fun setNote(value: String) {
            _approveDecline.update { it?.copy(note = value) }
        }

        fun dismissApproveDecline() {
            _approveDecline.value = null
        }

        fun approve() {
            val booking = loaded()?.takeIf { it.canApprove } ?: return
            _approveDecline.update {
                it?.copy(
                    approving = true,
                    submitting = true,
                    errorMessage = null,
                )
            }
            viewModelScope.launch {
                when (val result = repo.approveBooking(owner, bookingId, booking.reviewed)) {
                    is NetworkResult.Success -> {
                        _approveDecline.value = null
                        refresh()
                    }
                    is NetworkResult.Failure -> answerRefused(result.error, approve = true)
                }
            }
        }

        /** Refused in the sheet; a request that changed meanwhile closes it, and is read again before anyone answers. */
        private fun answerRefused(
            error: NetworkError,
            approve: Boolean,
        ) {
            val changed = errors.bookingChanged(error)
            if (changed == null) {
                _approveDecline.update {
                    it?.copy(approving = false, submitting = false, errorMessage = answerErrorMessage(error, approve))
                }
            } else {
                _toast.value = changed
                refresh()
            }
        }

        fun openNoShow() {
            val data = loaded()?.takeIf { it.canMarkNoShow } ?: return
            _noShow.value = NoShowSheetState(listOf(NoShowTarget(data.id, data.requesterName)), selectedIds = setOf(data.id))
        }

        fun dismissNoShow() {
            _noShow.value = null
        }

        fun confirmNoShow() {
            val asked = _noShow.value?.takeIf { it.canConfirm } ?: return
            _noShow.value = asked.copy(submitting = true, error = null)
            viewModelScope.launch {
                when (val result = repo.markNoShow(owner, bookingId)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Marked no-show."
                        refresh()
                    }
                    is NetworkResult.Failure -> {
                        val said = (errors.decode(result.error) as? SchedulingError.Generic)?.message
                        _noShow.update { it?.copy(submitting = false, error = said ?: "Couldn't mark it. Try again.") }
                    }
                }
            }
        }

        private val _openChat = MutableStateFlow<BookingChat?>(null)

        /** The chat Message asks the screen to open, once. */
        val openChat: StateFlow<BookingChat?> = _openChat.asStateFlow()
        private var chatJob: Job? = null

        /** Opens the chat with the customer: as the business for a business's booking, the one its quotes are sent in. */
        fun messageCustomer() {
            val data = loaded() ?: return
            val customerId = data.requesterUserId ?: return
            if (chatJob?.isActive == true) return
            chatJob =
                viewModelScope.launch {
                    val business = businessId.ifEmpty { null }
                    when (val result = chats?.createDirectChat(customerId, business)) {
                        is NetworkResult.Success ->
                            _openChat.value = BookingChat(result.data.roomId, customerId, data.requesterName, business)
                        is NetworkResult.Failure -> _toast.value = result.error.moneyMessage("Couldn't open the chat. Try again.")
                        null -> Unit
                    }
                }
        }

        fun openChatConsumed() {
            _openChat.value = null
        }

        fun showToast(message: String) {
            _toast.value = message
        }

        private val _collecting = MutableStateFlow(false)
        val collecting: StateFlow<Boolean> = _collecting.asStateFlow()

        private val _retryingRefund = MutableStateFlow(false)
        val retryingRefund: StateFlow<Boolean> = _retryingRefund.asStateFlow()

        /** "Try again" under a cancelled booking's refund: cancelling it again only tries what is still owed, never twice. */
        fun retryRefund() {
            val data = loaded() ?: return
            if (_retryingRefund.value || data.refund?.canRetry != true) return
            _retryingRefund.value = true
            viewModelScope.launch {
                when (repo.cancelBooking(owner, bookingId, null)) {
                    is NetworkResult.Success -> refresh()
                    is NetworkResult.Failure -> _toast.value = "Couldn't try again. Check your connection and try again."
                }
                _retryingRefund.value = false
            }
        }

        private val _markingDone = MutableStateFlow(false)
        val markingDone: StateFlow<Boolean> = _markingDone.asStateFlow()

        /** "Mark as done": the visit is over. */
        fun markDone() {
            if (_markingDone.value || loaded()?.canMarkDone != true) return
            _markingDone.value = true
            viewModelScope.launch {
                when (val result = repo.completeBooking(owner, bookingId)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Marked as done."
                        refresh()
                    }
                    is NetworkResult.Failure -> {
                        val said = (errors.decode(result.error) as? SchedulingError.Generic)?.message
                        _toast.value = said ?: "Couldn't mark it. Try again."
                    }
                }
                _markingDone.value = false
            }
        }

        /** One per bill, so a lost reply and a second tap never send two; a new one once it's sent. */
        private var collectRequestId = UUID.randomUUID().toString()

        private val _collectAsk = MutableStateFlow<CollectAsk?>(null)

        /** "Collect $160.00?" while it is asked. */
        val collectAsk: StateFlow<CollectAsk?> = _collectAsk.asStateFlow()

        fun askCollect() {
            if (!_collecting.value) _collectAsk.value = loaded()?.collectAsk
        }

        /** "Not yet". To a new sum too: then the page shows it. */
        fun leaveCollect() {
            val asked = _collectAsk.value
            _collectAsk.value = null
            if (asked?.changed == true) refresh()
        }

        /** "Collect $160.00": the bill for the sum they said yes to goes to the customer (Wave C). */
        fun collectBalance() {
            val asked = _collectAsk.value ?: return
            _collectAsk.value = null
            if (_collecting.value || loaded()?.collectText == null) return
            _collecting.value = true
            viewModelScope.launch {
                when (val result = repo.collectBalance(owner, bookingId, CollectBalanceRequest(collectRequestId, asked.cents))) {
                    is NetworkResult.Success -> {
                        collectRequestId = UUID.randomUUID().toString()
                        _toast.value = "Bill sent."
                        refresh()
                    }
                    is NetworkResult.Failure -> {
                        val said = errors.decode(result.error) as? SchedulingError.Generic
                        val now = said?.money?.takeIf { said.code == BALANCE_CHANGED }
                        if (now == null) {
                            _toast.value = said?.message ?: "Couldn't send the bill. Try again."
                        } else if (loaded() != null) {
                            _collectAsk.value = asked.again(now)
                        }
                    }
                }
                _collecting.value = false
            }
        }

        fun declineConfirm() {
            val booking = loaded()?.takeIf { it.canDecline } ?: return
            val sheet = _approveDecline.value ?: return
            val reason = sheet.note.ifBlank { sheet.selectedReason }
            _approveDecline.update { it?.copy(submitting = true, errorMessage = null) }
            viewModelScope.launch {
                when (val result = repo.declineBooking(owner, bookingId, reason, booking.reviewed)) {
                    is NetworkResult.Success -> {
                        _approveDecline.value = null
                        refresh()
                    }
                    is NetworkResult.Failure -> answerRefused(result.error, approve = false)
                }
            }
        }

        private companion object {
            const val OWNER_TOKEN_KEY = "bookingDetailOwnerToken"

            /** Another sum is left than the one that was shown: nothing was sent. */
            const val BALANCE_CHANGED = "BALANCE_CHANGED"
            const val BOOKINGS_MANAGE = "bookings.manage"
        }
    }
