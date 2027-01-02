@file:Suppress("PackageNaming", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.HostRescheduleRequest
import app.pantopus.android.data.api.models.scheduling.ReassignRequest
import app.pantopus.android.data.api.models.scheduling.ReviewedBooking
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.models.scheduling.reviewed
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import javax.inject.Inject

/** Someone who can take the booking: by name on a business's team, where the viewer may read it. */
data class MemberOption(
    val id: String,
    val initials: String,
    val label: String,
)

/** The E4 sheet state (null = hidden). */
data class RescheduleSheetUiState(
    val pillar: SchedulingPillar,
    val reassignOnly: Boolean,
    val allowReassign: Boolean,
    val currentLabel: String,
    val tz: String,
    val loading: Boolean = true,
    val submitting: Boolean = false,
    val slots: List<SlotDto> = emptyList(),
    val selectedDayEpoch: Long? = null,
    val selectedStart: String? = null,
    val members: List<MemberOption> = emptyList(),
    val selectedMemberId: String? = null,
    /** Who on a business's team goes to it now: whoever moves it keeps them, unless they pick someone else. */
    val currentHostId: String? = null,
    val conflict: SchedulingError.Conflict? = null,
    val errorMessage: String? = null,
    /** In a class, each person has a booking of their own: what moving one of them leaves as it is. */
    val classStays: String? = null,
) {
    /** The times the person picked to go can make. */
    val openSlots: List<SlotDto>
        get() = slots.filter { slot -> selectedMemberId == null || slot.eligibleHosts?.contains(selectedMemberId) != false }

    /** Without a day or time the person now picked can't make. */
    fun fitted(): RescheduleSheetUiState =
        copy(
            selectedStart = selectedStart?.takeIf { start -> openSlots.any { it.start == start } },
            selectedDayEpoch = selectedDayEpoch?.takeIf { day -> openSlots.any { slotLocalDate(it)?.toEpochDay() == day } },
        )
}

/**
 * E4 Reschedule / Reassign sheet. Reuses the shared `SlotTimeList` over a day
 * strip; honors tz (renders local, sends UTC). Reschedule →
 * `POST /bookings/:id/reschedule`; reassign-only → `…/reassign`. A 409
 * `SLOT_CONFLICT` routes to the shared `ConflictAlternativesSheet`; any other
 * refusal shows inline, in the server's words. On commit it sets [committed] so the detail
 * screen refetches.
 */
@HiltViewModel
class RescheduleReassignViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        savedStateHandle: SavedStateHandle,
        private val team: BusinessTeamRepository? = null,
    ) : ViewModel() {
        private val bookingId: String =
            savedStateHandle.get<String>(
                SchedulingRoutes.ARG_BOOKING_ID,
            ).orEmpty()

        private val _state = MutableStateFlow<RescheduleSheetUiState?>(null)
        val state: StateFlow<RescheduleSheetUiState?> = _state.asStateFlow()

        private val _committed = MutableStateFlow(false)
        val committed: StateFlow<Boolean> = _committed.asStateFlow()

        private val _notice = MutableStateFlow<String?>(null)

        /** Something to say once the sheet has closed: it moved without the person picked, or had changed before this. */
        val notice: StateFlow<String?> = _notice.asStateFlow()

        private var owner: SchedulingOwner = SchedulingOwner.Personal

        /** The booking the sheet was opened on: the yes is for that one only. */
        private var reviewed: ReviewedBooking? = null
        private var slotsJob: Job? = null
        private var classJob: Job? = null

        /** Everyone the server named for this booking (who it's with, who could take it); null: the team is read for names. */
        private var named: List<MemberOption>? = null

        fun open(
            owner: SchedulingOwner,
            pillar: SchedulingPillar,
            currentStartUtc: String?,
            currentEndUtc: String?,
            allowReassign: Boolean,
            reassignOnly: Boolean,
            currentHostId: String? = null,
            /** Who Reassign offers, as the server lists them (decisions 4 and 11, Dec 8); null where it didn't. */
            offered: List<MemberOption>? = null,
            /** Who it's with now, by the server's name for them. */
            assigned: MemberOption? = null,
            reviewed: ReviewedBooking? = null,
            /** Its service, when several people share one start. */
            classId: String? = null,
        ) {
            classJob?.cancel()
            this.owner = owner
            this.reviewed = reviewed
            named = offered?.let { listOfNotNull(assigned) + it }
            val tz = ZoneId.systemDefault().id
            val sheet =
                RescheduleSheetUiState(
                    pillar = pillar,
                    reassignOnly = reassignOnly,
                    allowReassign = allowReassign,
                    currentLabel = slotRangeLabel(currentStartUtc, currentEndUtc),
                    tz = tz,
                    loading = true,
                    currentHostId = currentHostId,
                )
            if (reassignOnly && offered != null) {
                // Handing it over: the server's list is the picker, as it comes.
                slotsJob?.cancel()
                _state.value = sheet.copy(loading = false, members = offered.filterNot { it.id == currentHostId })
                return
            }
            _state.value = sheet
            fetchSlots(tz)
            if (classId != null && currentStartUtc != null) readClass(classId, currentStartUtc)
        }

        fun dismiss() {
            slotsJob?.cancel()
            classJob?.cancel()
            _state.value = null
        }

        fun committedConsumed() {
            _committed.value = false
        }

        fun noticeConsumed() {
            _notice.value = null
        }

        /** Everybody else in the class, counted as its roster counts them. Only a note: a failed read says nothing. */
        private fun readClass(
            classId: String,
            startUtc: String,
        ) {
            classJob =
                viewModelScope.launch {
                    val answer = repo.getBookings(owner, eventTypeId = classId, from = startUtc, to = startUtc)
                    val found = (answer as? NetworkResult.Success)?.data?.bookings ?: return@launch
                    val others = found.count { it.id != bookingId && it.status in STAYS }
                    _state.update { it?.copy(classStays = classStaysNote(others, startUtc)) }
                }
        }

        /** The times for the sheet that is open: a read for one opened before it can't land on this one. */
        private fun fetchSlots(tz: String) {
            slotsJob?.cancel()
            slotsJob =
                viewModelScope.launch {
                    val names = async { named?.associate { it.id to it.label } ?: teamNames() }
                    val from = Instant.now().toString()
                    val to = Instant.now().plusSeconds(WINDOW_SECONDS).toString()
                    when (
                        val r =
                            repo.getBookingAvailableSlots(
                                owner,
                                bookingId,
                                from = from,
                                to = to,
                                tz = tz,
                            )
                    ) {
                        is NetworkResult.Success -> {
                            val slots = r.data.slots
                            // Where the server named who could take it, only they (and whoever has it now) are offered
                            // (decision 11): a viewer picked for the service is free at a time, but can't be given it.
                            val allowed = named?.map { it.id }?.toSet()
                            val members =
                                slots.flatMap { it.eligibleHosts.orEmpty() }
                                    .distinct()
                                    .filter { id -> allowed == null || id in allowed }
                                    .map { id -> memberOption(id, names.await()[id]) }
                            _state.update { sheet -> sheet?.copy(loading = false, slots = slots)?.withMembers(members) }
                        }
                        is NetworkResult.Failure ->
                            _state.update { it?.copy(loading = false, slots = emptyList()) }
                    }
                }
        }

        /** Handing it over offers everyone else; moving it starts with whoever goes to it now. */
        private fun RescheduleSheetUiState.withMembers(members: List<MemberOption>): RescheduleSheetUiState {
            if (reassignOnly) return copy(members = members.filterNot { it.id == currentHostId })
            val kept = copy(members = members, selectedMemberId = currentHostId?.takeIf { id -> members.any { it.id == id } })
            return kept.copy(selectedDayEpoch = kept.openSlots.firstOrNull()?.let { slotLocalDate(it)?.toEpochDay() })
        }

        private suspend fun teamNames(): Map<String, String> {
            val businessId = (owner as? SchedulingOwner.Business)?.businessUserId ?: return emptyMap()
            val members = (team?.members(businessId) as? NetworkResult.Success)?.data?.members.orEmpty()
            return members.mapNotNull { it.user }
                .mapNotNull { user -> (user.name?.takeIf { it.isNotBlank() } ?: user.username)?.let { user.id to it } }
                .toMap()
        }

        private fun memberOption(
            id: String,
            name: String?,
        ) = if (name == null) MemberOption(id, "·", "Member") else MemberOption(id, initialsOf(name), name)

        fun selectDay(epochDay: Long) {
            _state.update { it?.copy(selectedDayEpoch = epochDay) }
        }

        fun selectSlot(slot: SlotDto) {
            _state.update { it?.copy(selectedStart = slot.start, errorMessage = null) }
        }

        fun selectMember(id: String) {
            _state.update { it?.copy(selectedMemberId = id, errorMessage = null)?.fitted() }
        }

        fun dismissConflict() {
            _state.update { it?.copy(conflict = null) }
        }

        /** Re-submit immediately with a slot picked from the conflict-alternatives sheet. */
        fun pickAlternative(slot: SlotDto) {
            _state.update { it?.copy(selectedStart = slot.start, conflict = null) }
            confirm()
        }

        fun confirm() {
            val current = _state.value ?: return
            if (current.reassignOnly) {
                confirmReassign(current)
            } else {
                confirmReschedule(current)
            }
        }

        private fun confirmReassign(current: RescheduleSheetUiState) {
            val host = current.selectedMemberId ?: return
            _state.update { it?.copy(submitting = true, errorMessage = null) }
            viewModelScope.launch {
                when (
                    val r =
                        repo.reassignBooking(
                            owner,
                            bookingId,
                            ReassignRequest(hostUserId = host, reviewed = reviewed),
                        )
                ) {
                    is NetworkResult.Success -> commit()
                    is NetworkResult.Failure -> applyError(r.error, reassign = true)
                }
            }
        }

        private fun confirmReschedule(current: RescheduleSheetUiState) {
            val start = current.selectedStart ?: return
            // Left unsaid, a service the team shares could go to whoever is next.
            val host = current.selectedMemberId ?: current.currentHostId
            _state.update { it?.copy(submitting = true, errorMessage = null, conflict = null) }
            viewModelScope.launch {
                when (
                    val r =
                        repo.rescheduleBooking(
                            owner,
                            bookingId,
                            HostRescheduleRequest(startAt = start, hostUserId = host, reviewed = reviewed),
                        )
                ) {
                    is NetworkResult.Success -> handOver(current, moved = r.data.booking)
                    is NetworkResult.Failure -> applyError(r.error, reassign = false)
                }
            }
        }

        /**
         * A move takes the person picked only where the team shares the service round; elsewhere it stays with whoever
         * had it. So when it came back with someone else, or with nobody, the one picked is asked for by name. It has
         * moved either way.
         */
        private suspend fun handOver(
            current: RescheduleSheetUiState,
            moved: BookingDto,
        ) {
            val picked = current.selectedMemberId?.takeIf { it != moved.hostUserId }
            if (picked != null) {
                // The booking as the move left it, not as the sheet opened on it.
                val handed = repo.reassignBooking(owner, bookingId, ReassignRequest(hostUserId = picked, reviewed = moved.reviewed()))
                if (handed is NetworkResult.Failure) {
                    val name = current.members.firstOrNull { it.id == picked }?.label ?: "them"
                    _notice.value = listOfNotNull("Moved, but it couldn't go to $name.", refusal(handed.error)).joinToString(" ")
                }
            }
            commit()
        }

        private fun applyError(
            error: NetworkError,
            reassign: Boolean,
        ) {
            val changed = errors.bookingChanged(error)
            if (changed != null) {
                // Someone else changed it first: back to the booking, read again.
                _notice.value = changed
                commit()
                return
            }
            val conflict = errors.decode(error) as? SchedulingError.Conflict
            val message = if (conflict == null) refusal(error) ?: genericError(reassign) else null
            _state.update { it?.copy(submitting = false, conflict = conflict, errorMessage = message) }
        }

        /** Why the server refused, in its own sentence. */
        private fun refusal(error: NetworkError): String? =
            when (error) {
                is NetworkError.ClientError -> NetworkError.ClientError.friendlyClientMessage(error.body)
                is NetworkError.Forbidden -> error.reason
                else -> null
            }

        private fun genericError(reassign: Boolean): String =
            if (reassign) "Couldn't reassign — try again." else "Couldn't save the new time — try again."

        private fun commit() {
            _state.value = null
            _committed.value = true
        }

        private companion object {
            const val WINDOW_SECONDS = 60L * 60 * 24 * 30
            val STAYS = setOf("confirmed", "pending", "completed")
        }
    }
