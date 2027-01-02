@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.ServiceBookingDto
import app.pantopus.android.data.api.models.scheduling.ServiceBookingRequest
import app.pantopus.android.data.api.models.scheduling.ServiceChoiceDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedDto
import app.pantopus.android.data.api.models.scheduling.UpdateBookingPageRequest
import app.pantopus.android.data.api.models.scheduling.VisitInTheWayDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessResourcesRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.ServiceBookingRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.ways.ServiceWaysDraft
import app.pantopus.android.ui.screens.scheduling.business.NeedsChoice
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Someone on the team who could do the service. */
data class ServiceBookingPerson(
    val id: String,
    val name: String,
)

/** The online booking sheet as it draws: what is saved, and what the person has changed. */
data class ServiceBookingUi(
    val itemId: String = "",
    val serviceName: String = "",
    /** The item's own form, under this sheet, has changes that aren't saved. */
    val itemHasUnsaved: Boolean = false,
    /** Null until read. */
    val saved: ServiceBookingDto? = null,
    val loadError: String? = null,
    val on: Boolean = false,
    val pay: String? = null,
    val payChoices: List<ServiceChoiceDto> = emptyList(),
    val where: String? = null,
    /** Dollars as typed. */
    val deposit: String = "",
    /** What a customer who cancels gets back. */
    val cancel: String? = null,
    val durationMin: Int? = null,
    val requiresApproval: Boolean = false,
    val staff: Set<String> = emptySet(),
    val team: List<ServiceBookingPerson> = emptyList(),
    val saving: Boolean = false,
    val error: String? = null,
    /** Where [error] is mended, when that is somewhere else: "payouts" or "location". */
    val errorFix: String? = null,
    /** The visits [error] is about: each opens that booking. */
    val errorVisits: List<VisitInTheWayDto> = emptyList(),
    /** What the person changed in what it needs; null while they changed nothing. */
    val changedNeeds: List<ServiceNeedDto>? = null,
    /** What else customers can do with it; null without that part of the sheet. */
    val ways: ServiceWaysDraft? = null,
) {
    /** What it needs of the business's rooms and equipment; null from a server that doesn't know them. */
    val needs: NeedsChoice? get() = saved?.let { now -> now.needs?.let { NeedsChoice(it, changedNeeds, now.isClass) } }

    /** Nothing about booking it differs from what is saved. */
    val bookingUntouched: Boolean
        get() =
            saved?.let {
                needs?.isNew != true &&
                    listOf(on, pay, where, deposit, cancel, durationMin, requiresApproval, staff) ==
                    listOf(it.on, it.pay, it.where, it.depositText, it.cancel, it.durationMin, it.requiresApproval, it.staffUserIds.toSet())
            } ?: true

    /** Something in the sheet, or in the item's form under it, isn't saved: leaving for another screen loses it. */
    val hasUnsaved: Boolean get() = itemHasUnsaved || !bookingUntouched || ways?.isNew == true

    /** The way to pay that is picked, saved or not, takes money that can go back. */
    val asksCancel: Boolean get() = payChoices.any { it.key == pay && it.asksCancel }

    /**
     * It is off and something this sheet can't mend stands in the way of switching it on. Missing opening hours aren't
     * that while there is a team to pick from: someone with a schedule of their own mends them, and is picked once it's on.
     */
    val cantSwitchOn: Boolean
        get() {
            val block = saved?.takeUnless { it.on }?.blocked ?: return false
            val staffMayMend = block.code == ServiceBookingViewModel.HOURS_NEEDED && team.size > 1
            return block.code !in ServiceBookingViewModel.PAGE_CODES && !staffMayMend
        }
}

/** The deposit in dollars, as its field has it. */
private val ServiceBookingDto.depositText: String
    get() = depositCents?.takeIf { it > 0 }?.let(MoneyText::dollarsField).orEmpty()

/**
 * "Allow online booking" on one of the business's services (Wave C). The server says what can be chosen and why not;
 * the sheet keeps the person's choices until Save, and shows what the server then answers.
 */
@HiltViewModel
class ServiceBookingViewModel
    @Inject
    constructor(
        private val bookings: ServiceBookingRepository,
        private val team: BusinessTeamRepository,
        private val scheduling: SchedulingRepository,
        private val flags: SchedulingFeatureFlags,
        private val resources: BusinessResourcesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        val businessId: String = savedStateHandle.get<String>(BUSINESS_CATALOG_BUSINESS_ID_KEY).orEmpty()

        /** Kept here, so the sheet stands as it was after a page opened from it. */
        private val _isOpen = MutableStateFlow(false)
        val isOpen: StateFlow<Boolean> = _isOpen.asStateFlow()

        private val _ui = MutableStateFlow(ServiceBookingUi())
        val ui: StateFlow<ServiceBookingUi> = _ui.asStateFlow()

        private var loadJob: Job? = null

        /** A save or a reopening on its way: its answer is for the service it was sent for, and no other. */
        private var changeJob: Job? = null

        fun open(
            itemId: String,
            serviceName: String,
            itemHasUnsaved: Boolean = false,
        ) {
            changeJob?.cancel()
            _ui.value =
                ServiceBookingUi(
                    itemId = itemId,
                    serviceName = serviceName,
                    itemHasUnsaved = itemHasUnsaved,
                    team = _ui.value.team,
                )
            _isOpen.value = true
            load()
        }

        fun close() {
            _isOpen.value = false
        }

        /** Back from a page the sheet opened: the rooms and equipment may be others now. What was changed here stays. */
        fun comeBack() {
            val ui = _ui.value
            if (ui.saved?.needs == null || ui.saving) return
            viewModelScope.launch {
                val now = (bookings.booking(businessId, ui.itemId) as? NetworkResult.Success)?.data?.needs ?: return@launch
                _ui.update { if (it.itemId == ui.itemId) it.copy(saved = it.saved?.copy(needs = now)) else it }
            }
        }

        fun setNeeds(choice: NeedsChoice) =
            _ui.update { it.copy(changedNeeds = choice.changed, error = null, errorFix = null, errorVisits = emptyList()) }

        fun load() {
            val itemId = _ui.value.itemId
            _ui.update { it.copy(loadError = null) }
            loadJob?.cancel()
            loadJob =
                viewModelScope.launch {
                    when (val result = bookings.booking(businessId, itemId)) {
                        is NetworkResult.Success -> {
                            show(result.data)
                            if (_ui.value.team.isEmpty()) loadTeam()
                        }
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(loadError = result.error.moneyMessage("Couldn't load online booking.")) }
                    }
                }
        }

        /** Only to put names to who does it; without them that choice isn't offered. */
        private suspend fun loadTeam() {
            val members = (team.members(businessId) as? NetworkResult.Success)?.data?.members.orEmpty()
            val people =
                members.mapNotNull { member ->
                    val user = member.user ?: return@mapNotNull null
                    val name = user.name?.takeIf { it.isNotBlank() } ?: user.username ?: return@mapNotNull null
                    ServiceBookingPerson(user.id, name)
                }
            _ui.update { it.copy(team = people) }
        }

        private fun show(booking: ServiceBookingDto) =
            _ui.update {
                it.copy(
                    saved = booking,
                    on = booking.on,
                    pay = booking.pay,
                    payChoices = booking.payChoices.map(::asTaken),
                    where = booking.where,
                    deposit = booking.depositText,
                    cancel = booking.cancel,
                    durationMin = booking.durationMin,
                    requiresApproval = booking.requiresApproval,
                    staff = booking.staffUserIds.toSet(),
                    saving = false,
                    error = null,
                    errorFix = null,
                    errorVisits = emptyList(),
                    changedNeeds = null,
                    ways = ServiceWaysDraft.of(booking.ways, keeping = it.ways),
                )
            }

        /** Until paying to book is on in the apps, customers can book only what costs nothing to book. */
        private fun asTaken(choice: ServiceChoiceDto): ServiceChoiceDto =
            if (flags.paidSchedulingEnabled || choice.key == PAY_AT_VISIT || !choice.available) {
                choice
            } else {
                choice.copy(available = false, whyNot = "Customers can't pay to book in the app yet.")
            }

        /**
         * Switched on for the first time, it starts as something customers can do. One that is already on keeps the way
         * to pay it was saved with, whatever this app can offer.
         */
        fun setOn(on: Boolean) =
            _ui.update { ui ->
                val choices = ui.payChoices.filter { it.available }
                val kept = ui.saved?.on == true && ui.pay == ui.saved.pay
                val usable = !on || kept || choices.isEmpty() || choices.any { it.key == ui.pay }
                ui.copy(on = on, pay = if (usable) ui.pay else choices.first().key, error = null)
            }

        fun setPay(key: String) = _ui.update { it.copy(pay = key, error = null) }

        fun setWhere(key: String) = _ui.update { it.copy(where = key, error = null) }

        fun setDeposit(value: String) = _ui.update { it.copy(deposit = value, error = null) }

        fun setCancel(key: String) = _ui.update { it.copy(cancel = key, error = null) }

        fun setDuration(minutes: Int) = _ui.update { it.copy(durationMin = minutes, error = null) }

        fun setRequiresApproval(on: Boolean) = _ui.update { it.copy(requiresApproval = on, error = null) }

        fun toggleStaff(id: String) = _ui.update { it.copy(staff = if (id in it.staff) it.staff - id else it.staff + id, error = null) }

        /**
         * The page customers book on is paused or off while this service is on: opens it again. What was changed here
         * and not saved stays as it is.
         */
        fun reopen(onOpened: () -> Unit) {
            val ui = _ui.value
            val code = ui.saved?.blocked?.code
            if (ui.saving || code == null) return
            _ui.update { it.copy(saving = true, error = null, errorFix = null, errorVisits = emptyList()) }
            changeJob =
                viewModelScope.launch {
                    val opened =
                        if (code == PAGE_PAUSED) {
                            scheduling.updateBookingPage(SchedulingOwner.Business(businessId), UpdateBookingPageRequest(isPaused = false))
                        } else {
                            bookings.change(businessId, ui.itemId, ServiceBookingRequest(on = true))
                        }
                    when (val now = (opened as? NetworkResult.Failure) ?: bookings.booking(businessId, ui.itemId)) {
                        is NetworkResult.Success -> {
                            _ui.update { it.copy(saving = false, saved = now.data, ways = ServiceWaysDraft.of(now.data.ways, it.ways)) }
                            onOpened()
                        }
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(saving = false, error = now.error.moneyMessage("Couldn't open bookings. Try again.")) }
                    }
                }
        }

        fun setWay(
            key: String,
            on: Boolean,
        ) = _ui.update { it.copy(ways = it.ways?.with(key, on), error = null) }

        /**
         * The ways are saved apart, after the rest: pressed again after one of the two failed, only that one is sent.
         */
        fun save(onSaved: (ServiceBookingDto) -> Unit) {
            val ui = _ui.value
            if (ui.saving || ui.saved?.canChange != true) return
            if (ui.ways?.isNew == true && ui.bookingUntouched) {
                changeJob = viewModelScope.launch { saveWays(ui.itemId, note = "Saved.", onSaved) }
                return
            }
            val deposit = MoneyText.centsFromDollars(ui.deposit.trim())?.takeIf { it > 0 }
            if (ui.on && ui.pay == PAY_DEPOSIT && deposit == null) {
                _ui.update { it.copy(error = "Enter the deposit in dollars, like 50.00.", errorFix = null, errorVisits = emptyList()) }
                return
            }
            val request =
                if (ui.on) {
                    ServiceBookingRequest(
                        on = true,
                        pay = ui.pay,
                        depositCents = deposit.takeIf { ui.pay == PAY_DEPOSIT },
                        durationMin = ui.durationMin,
                        requiresApproval = ui.requiresApproval,
                        staffUserIds = ui.staff.toList(),
                        where = ui.where,
                        cancel = ui.cancel.takeIf { ui.asksCancel },
                        needs = ui.needs?.takeIf { it.isNew }?.value,
                    )
                } else {
                    ServiceBookingRequest(on = false)
                }
            _ui.update { it.copy(saving = true, error = null, errorFix = null, errorVisits = emptyList()) }
            changeJob =
                viewModelScope.launch {
                    when (val result = bookings.change(businessId, ui.itemId, request)) {
                        is NetworkResult.Success -> {
                            show(result.data)
                            if (_ui.value.ways?.isNew == true) saveWays(ui.itemId, result.data.note, onSaved) else onSaved(result.data)
                        }
                        is NetworkResult.Failure ->
                            _ui.update {
                                it.copy(
                                    saving = false,
                                    error = result.error.moneyMessage("Couldn't save. Try again."),
                                    errorFix = FIXES[result.error.serverCode],
                                    errorVisits = resources.visitsIn(result.error),
                                )
                            }
                    }
                }
        }

        /** [note]: what to say once they are saved too; null says what the switch is now. */
        private suspend fun saveWays(
            itemId: String,
            note: String?,
            onSaved: (ServiceBookingDto) -> Unit,
        ) {
            val request = _ui.value.ways?.request ?: return
            _ui.update { it.copy(saving = true, error = null, errorFix = null, errorVisits = emptyList()) }
            when (val result = bookings.setWays(businessId, itemId, request)) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(ways = null) }
                    show(result.data)
                    onSaved(result.data.copy(note = note))
                }
                is NetworkResult.Failure -> {
                    // Somebody else changed them meanwhile: theirs show. One now lacks what it needs: it says so, and the
                    // switches stay.
                    val code = result.error.serverCode
                    val now = if (code in READ_AGAIN) (bookings.booking(businessId, itemId) as? NetworkResult.Success)?.data else null
                    _ui.update {
                        it.copy(
                            saving = false,
                            error = result.error.moneyMessage("Couldn't save. Try again."),
                            ways = if (now == null) it.ways else ServiceWaysDraft.of(now.ways, it.ways.takeIf { code != WAYS_CHANGED }),
                        )
                    }
                }
            }
        }

        companion object {
            const val PAY_DEPOSIT = "deposit"
            const val PAGE_PAUSED = "PAGE_PAUSED"

            /** No opening hours, and nobody picked for it has a schedule of their own. */
            const val HOURS_NEEDED = "HOURS_NEEDED"

            /** The service is on, and only the page customers book on isn't: the switch still works. */
            val PAGE_CODES = setOf(PAGE_PAUSED, "PAGE_OFF")
            private const val PAY_AT_VISIT = "visit"
            private const val WAYS_CHANGED = "WAYS_CHANGED"

            /** Refusals of the ways after which the sheet reads them again. */
            private val READ_AGAIN = setOf(WAYS_CHANGED, "WAY_UNAVAILABLE")

            /** Refusals of a save that are mended somewhere else, and where. */
            private val FIXES = mapOf("PAYOUTS_NOT_READY" to "payouts", "WHERE_INVALID" to "location")
        }
    }
