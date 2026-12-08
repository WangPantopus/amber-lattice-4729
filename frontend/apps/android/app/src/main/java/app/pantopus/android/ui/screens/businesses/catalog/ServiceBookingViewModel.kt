@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.ServiceBookingDto
import app.pantopus.android.data.api.models.scheduling.ServiceBookingRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.ServiceBookingRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.ui.screens.businesses.money.MoneyText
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
    /** Null until read. */
    val saved: ServiceBookingDto? = null,
    val loadError: String? = null,
    val on: Boolean = false,
    val pay: String? = null,
    /** Dollars as typed. */
    val deposit: String = "",
    val durationMin: Int? = null,
    val requiresApproval: Boolean = false,
    val staff: Set<String> = emptySet(),
    val team: List<ServiceBookingPerson> = emptyList(),
    val saving: Boolean = false,
    val error: String? = null,
)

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
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_CATALOG_BUSINESS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(ServiceBookingUi())
        val ui: StateFlow<ServiceBookingUi> = _ui.asStateFlow()

        private var loadJob: Job? = null

        fun open(
            itemId: String,
            serviceName: String,
        ) {
            _ui.value = ServiceBookingUi(itemId = itemId, serviceName = serviceName, team = _ui.value.team)
            load()
        }

        fun load() {
            val itemId = _ui.value.itemId
            _ui.update { it.copy(loadError = null) }
            loadJob?.cancel()
            loadJob =
                viewModelScope.launch {
                    when (val result = bookings.booking(businessId, itemId)) {
                        is NetworkResult.Success -> show(result.data)
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(loadError = result.error.moneyMessage("Couldn't load online booking.")) }
                    }
                    if (_ui.value.team.isEmpty()) loadTeam()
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
                    deposit = booking.depositCents?.takeIf { cents -> cents > 0 }?.let(MoneyText::dollarsField).orEmpty(),
                    durationMin = booking.durationMin,
                    requiresApproval = booking.requiresApproval,
                    staff = booking.staffUserIds.toSet(),
                    saving = false,
                    error = null,
                )
            }

        fun setOn(on: Boolean) = _ui.update { it.copy(on = on, error = null) }

        fun setPay(key: String) = _ui.update { it.copy(pay = key, error = null) }

        fun setDeposit(value: String) = _ui.update { it.copy(deposit = value, error = null) }

        fun setDuration(minutes: Int) = _ui.update { it.copy(durationMin = minutes, error = null) }

        fun setRequiresApproval(on: Boolean) = _ui.update { it.copy(requiresApproval = on, error = null) }

        fun toggleStaff(id: String) = _ui.update { it.copy(staff = if (id in it.staff) it.staff - id else it.staff + id, error = null) }

        fun save(onSaved: (on: Boolean) -> Unit) {
            val ui = _ui.value
            if (ui.saving || ui.saved?.canChange != true) return
            val deposit = MoneyText.centsFromDollars(ui.deposit.trim())?.takeIf { it > 0 }
            if (ui.on && ui.pay == PAY_DEPOSIT && deposit == null) {
                _ui.update { it.copy(error = "Enter the deposit in dollars, like 50.00.") }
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
                    )
                } else {
                    ServiceBookingRequest(on = false)
                }
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                when (val result = bookings.change(businessId, ui.itemId, request)) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        onSaved(result.data.on)
                    }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(saving = false, error = result.error.moneyMessage("Couldn't save. Try again.")) }
                }
            }
        }

        companion object {
            const val PAY_DEPOSIT = "deposit"
        }
    }
