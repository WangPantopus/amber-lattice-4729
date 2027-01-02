package app.pantopus.android.ui.screens.scheduling.business

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BusinessResourceDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceListDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessResourcesRepository
import app.pantopus.android.data.businesses.ResourceRefusal
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.businessOwner
import app.pantopus.android.ui.screens.scheduling.eventtypes.SchedulingEditorOwnerRelay
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A new room or piece of equipment, or the changes to [one]. */
data class ResourceDraft(
    val one: BusinessResourceDto? = null,
    val name: String = one?.name.orEmpty(),
    val kind: String = one?.kind.orEmpty(),
    val count: Int = one?.count ?: 1,
    val placeId: String? = one?.locationId,
    val saving: Boolean = false,
    val refusal: ResourceRefusal? = null,
) {
    private val isChanged: Boolean
        get() = one == null || name.trim() != one.name || kind != one.kind || count != one.count || placeId != one.locationId

    val canSave: Boolean get() = name.isNotBlank() && isChanged && !saving

    /** What was changed, and nothing else: what somebody else changed meanwhile stays. */
    fun request(): BusinessResourceRequest =
        BusinessResourceRequest(
            name = name.trim().takeIf { it != one?.name },
            kind = kind.takeIf { it != one?.kind },
            count = count.takeIf { it != one?.count },
            locationId = placeId.takeIf { it != one?.locationId },
        )
}

data class BusinessResourcesUi(
    /** Null until read. */
    val list: BusinessResourceListDto? = null,
    val error: String? = null,
    val draft: ResourceDraft? = null,
    /** "Saved", once. */
    val notice: String? = null,
)

/** A business's rooms, chairs and equipment: its team reads them, whoever edits its services changes them. */
@HiltViewModel
class BusinessResourcesViewModel
    @Inject
    constructor(
        private val resources: BusinessResourcesRepository,
        private val editorOwner: SchedulingEditorOwnerRelay,
        auth: AuthRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        /** The business this was opened for; a person signed in as the business itself has no other. */
        private val businessId: String =
            savedStateHandle.businessOwner()?.businessUserId
                ?: (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()

        private val _ui = MutableStateFlow(BusinessResourcesUi())
        val ui: StateFlow<BusinessResourcesUi> = _ui.asStateFlow()

        private var reading: Job? = null

        /** Reads the list. One that is shown stays meanwhile, and so does a change that is open over it. */
        fun load() {
            if (_ui.value.draft?.saving == true) return
            _ui.update { it.copy(error = null) }
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    when (val answer = resources.list(businessId)) {
                        is NetworkResult.Success -> _ui.update { it.copy(list = answer.data) }
                        is NetworkResult.Failure -> unread(answer.error)
                    }
                }
        }

        /** What was read stays through a lost connection, and goes once this person may not read it any more. */
        private fun unread(error: NetworkError) =
            _ui.update {
                val refused = error is NetworkError.Forbidden || error is NetworkError.NotFound
                if (refused) BusinessResourcesUi(error = error.message) else it.copy(error = error.message)
            }

        fun add() {
            val list = _ui.value.list?.takeIf { it.canChange } ?: return
            edit(ResourceDraft(kind = list.kinds.firstOrNull()?.key.orEmpty(), placeId = list.places.firstOrNull()?.id))
        }

        fun open(one: BusinessResourceDto) {
            if (_ui.value.list?.canChange == true) edit(ResourceDraft(one))
        }

        fun edit(draft: ResourceDraft) = _ui.update { it.copy(draft = draft.copy(refusal = null)) }

        fun close() = _ui.update { if (it.draft?.saving == true) it else it.copy(draft = null) }

        fun noticeShown() = _ui.update { it.copy(notice = null) }

        fun save() {
            val draft = _ui.value.draft?.takeIf { it.canSave } ?: return
            change(draft, if (draft.one == null) "Added" else "Saved") { resources.save(businessId, draft.one?.id, draft.request()) }
        }

        fun remove() {
            val draft = _ui.value.draft?.takeUnless { it.saving } ?: return
            val one = draft.one ?: return
            change(draft, "Removed") { resources.remove(businessId, one.id) }
        }

        private fun change(
            draft: ResourceDraft,
            done: String,
            send: suspend () -> NetworkResult<BusinessResourceListDto>,
        ) {
            // An answer from before the change would put the old list back.
            reading?.cancel()
            _ui.update { it.copy(draft = draft.copy(saving = true, refusal = null)) }
            viewModelScope.launch {
                when (val answer = send()) {
                    is NetworkResult.Success -> _ui.value = BusinessResourcesUi(list = answer.data, notice = done)
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(draft = draft.copy(saving = false, refusal = resources.refusal(answer.error))) }
                }
            }
        }

        /** The page of these, from the business's booking settings. */
        fun listRoute(): String = SchedulingRoutes.businessResources(businessId)

        fun visitRoute(bookingId: String): String = businessBooking(bookingId, businessId)

        /** A service that needs one, opened as this business's. */
        fun serviceRoute(eventTypeId: String): String {
            editorOwner.pending = SchedulingOwner.Business(businessId)
            return SchedulingRoutes.eventTypeEditor(eventTypeId)
        }
    }
