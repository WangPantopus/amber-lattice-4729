package app.pantopus.android.ui.screens.scheduling.business

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessResourcesRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.ResourceRefusal
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** "What it needs" of one service, saved on its own. */
data class ServiceNeedsUi(
    val businessId: String,
    val eventTypeId: String,
    val choice: NeedsChoice,
    /** The server said this person may not change the business's services. */
    val locked: Boolean = false,
    val saving: Boolean = false,
    val refusal: ResourceRefusal? = null,
)

/** The sheet of a service's editor. It is kept here, so it stands as it was after a visit was opened from it. */
@HiltViewModel
class ServiceNeedsViewModel
    @Inject
    constructor(
        private val resources: BusinessResourcesRepository,
        private val team: BusinessTeamRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow<ServiceNeedsUi?>(null)
        val ui: StateFlow<ServiceNeedsUi?> = _ui.asStateFlow()

        fun open(
            businessId: String,
            eventTypeId: String,
            needs: ServiceNeedsDto,
            isClass: Boolean,
        ) {
            _ui.value = ServiceNeedsUi(businessId, eventTypeId, NeedsChoice(needs, isClass = isClass))
            viewModelScope.launch {
                // Only a real answer locks it; the server checks the save all the same.
                val access = (team.access(businessId) as? NetworkResult.Success)?.data ?: return@launch
                val locked = !access.allows(BusinessPermission.CATALOG_EDIT)
                _ui.update { if (it?.eventTypeId == eventTypeId) it.copy(locked = locked) else it }
            }
        }

        /** Read again, after a page this opened: what the person chose meanwhile stays. */
        fun refresh(needs: ServiceNeedsDto) = _ui.update { it?.copy(choice = it.choice.copy(needs = needs)) }

        fun choose(choice: NeedsChoice) = _ui.update { it?.copy(choice = choice, refusal = null) }

        fun close() = _ui.update { if (it?.saving == true) it else null }

        fun save(onSaved: (ServiceNeedsDto) -> Unit) {
            val asked = _ui.value?.takeUnless { it.saving || it.locked || !it.choice.isNew } ?: return
            _ui.value = asked.copy(saving = true, refusal = null)
            viewModelScope.launch {
                when (val answer = resources.setNeeds(asked.businessId, asked.eventTypeId, asked.choice.value)) {
                    is NetworkResult.Success -> {
                        _ui.value = null
                        onSaved(answer.data)
                    }
                    is NetworkResult.Failure ->
                        _ui.update { it?.copy(saving = false, refusal = resources.refusal(answer.error)) }
                }
            }
        }
    }
