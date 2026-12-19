package app.pantopus.android.ui.screens.dispatch

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.DispatchCandidateDto
import app.pantopus.android.data.api.models.dispatch.DraftDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.dispatchCode
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.files.FilesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/** The ask as it draws: the words and photos, then what the server suggests, then sending to the businesses picked. */
data class DispatchAskUi(
    val prompt: String = "",
    val drafting: Boolean = false,
    val draft: DraftDispatchResponse? = null,
    /** The words businesses will read (the server's tidied summary), as the person leaves them. */
    val summary: String = "",
    /** The businesses ticked to ask; at most [MAX_PICKED]. */
    val picked: Set<String> = emptySet(),
    /** With a rebook offered: the person asked for other quotes instead, so the whole list shows. */
    val showsOthers: Boolean = false,
    val sending: Boolean = false,
    val error: String? = null,
    /** 403 `VERIFIED_HOME_REQUIRED`: asking needs a verified home first. */
    val needsHome: Boolean = false,
    /** The server has dispatch off for this person (404): the screen says so and goes. */
    val off: Boolean = false,
) {
    /** The businesses offered, best first; a count of people (2B) never lists here. */
    val businesses: List<DispatchCandidateDto>
        get() = draft?.candidatesPreview.orEmpty().filter { it.businessId != null }

    /** The business this person paid before for this kind of work, when the server offers a rebook. */
    val rebook: DispatchCandidateDto?
        get() = businesses.firstOrNull()?.takeIf { draft?.suggestedRoute == ROUTE_REBOOK && it.paidBefore != null }

    companion object {
        const val MAX_PICKED = 3
        const val ROUTE_REBOOK = "direct_rebook"
        const val ROUTE_STOREFRONT = "wave_d_storefront"
        const val MIN_PROMPT = 3
        const val MAX_PROMPT = 1000
        const val MAX_SUMMARY = 500
    }
}

/**
 * "What do you need?" (Track A 2A, spec §4 steps 1–3, §5.1): the person says what they need (and adds photos); the
 * server drafts it privately and answers what fits: a business they paid before to rebook in one tap, the 2–3 businesses
 * it suggests to ask, a shop to buy from (Wave D), or, with nobody to suggest, a calm ask for Pulse. Nothing is sent to
 * any business until the person picks them and taps Send. One `client_request_id` per wording, kept across retries, so
 * a lost reply never makes a second draft.
 */
@HiltViewModel
class DispatchAskViewModel
    @Inject
    constructor(
        private val dispatch: DispatchRepository,
        files: FilesRepository,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String? = savedState.get<String>(HOME_ID_KEY)?.takeIf { it.isNotBlank() }
        private val _ui = MutableStateFlow(DispatchAskUi())
        val ui: StateFlow<DispatchAskUi> = _ui.asStateFlow()

        val photos = DispatchPhotoUploads(files, viewModelScope)

        private val _sent = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The request was sent: its page, by id, opens in this screen's place. */
        val sent: SharedFlow<String> = _sent.asSharedFlow()

        /** The wording and photos the current request id was made for. */
        private var requestFor: Pair<String, List<String>>? = null
        private var requestId: String = UUID.randomUUID().toString()

        fun setPrompt(value: String) =
            _ui.update {
                it.copy(prompt = value.take(DispatchAskUi.MAX_PROMPT), error = null, needsHome = false)
            }

        fun setSummary(value: String) = _ui.update { it.copy(summary = value.take(DispatchAskUi.MAX_SUMMARY), error = null) }

        /** Back to the words: the suggestions go; asking again makes a new draft if the words changed. */
        fun edit() = _ui.update { it.copy(draft = null, picked = emptySet(), showsOthers = false, error = null) }

        fun draft() {
            val ui = _ui.value
            val prompt = ui.prompt.trim()
            if (ui.drafting || prompt.length < DispatchAskUi.MIN_PROMPT) return
            if (photos.busy) return _ui.update { it.copy(error = "Wait a moment while your photos upload.") }
            val ids = photos.fileIds
            if (requestFor != prompt to ids) {
                requestFor = prompt to ids
                requestId = UUID.randomUUID().toString()
            }
            _ui.update { it.copy(drafting = true, error = null, needsHome = false) }
            viewModelScope.launch {
                val request =
                    DraftDispatchRequest(
                        prompt = prompt,
                        dispatchKind = null,
                        homeId = homeId,
                        photoFileIds = ids.ifEmpty { null },
                        clientRequestId = requestId,
                    )
                when (val result = dispatch.draft(request)) {
                    is NetworkResult.Success -> shown(result.data)
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                drafting = false,
                                off = result.error.isOff,
                                needsHome = result.error.dispatchCode() == "VERIFIED_HOME_REQUIRED",
                                error = result.error.dispatchMessage("Couldn't look this up. Try again."),
                            )
                        }
                }
            }
        }

        private fun shown(draft: DraftDispatchResponse) {
            val offered = draft.candidatesPreview.orEmpty().filter { it.businessId != null }
            val picked =
                offered
                    .filter { it.preselected == true }
                    .mapNotNull { it.businessId }
                    .take(DispatchAskUi.MAX_PICKED)
                    .toSet()
            _ui.update {
                it.copy(
                    drafting = false,
                    draft = draft,
                    summary = draft.dispatch?.scope?.summary.orEmpty(),
                    picked = picked,
                    showsOthers = false,
                )
            }
        }

        fun toggle(businessId: String) =
            _ui.update { ui ->
                val picked =
                    when {
                        businessId in ui.picked -> ui.picked - businessId
                        ui.picked.size >= DispatchAskUi.MAX_PICKED -> ui.picked
                        else -> ui.picked + businessId
                    }
                ui.copy(picked = picked, error = null)
            }

        /** "Get other quotes instead": the rebook gives way to the list, with the business paid before not ticked. */
        fun showOthers() =
            _ui.update { ui ->
                val others = ui.businesses.drop(1).mapNotNull { it.businessId }.take(DispatchAskUi.MAX_PICKED).toSet()
                ui.copy(showsOthers = true, picked = others)
            }

        /** One tap: ask only the business paid before. */
        fun rebook() {
            val business = _ui.value.rebook?.businessId ?: return
            send(listOf(business))
        }

        /** Sends to the businesses ticked. */
        fun sendPicked() {
            val ui = _ui.value
            val ordered = ui.businesses.mapNotNull { it.businessId }.filter { it in ui.picked }
            if (ordered.isEmpty()) return _ui.update { it.copy(error = "Choose at least one business.") }
            send(ordered)
        }

        private fun send(businessIds: List<String>) {
            val ui = _ui.value
            val drafted = ui.draft?.dispatch ?: return
            val dispatchId = drafted.id.takeIf { it.isNotBlank() } ?: return
            if (ui.sending) return
            val original = drafted.scope?.summary.orEmpty()
            val summary = ui.summary.trim().takeIf { it.isNotEmpty() && it != original.trim() }
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                when (val result = dispatch.route(dispatchId, businessIds, summary)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(sending = false) }
                        _sent.emit(result.data?.id?.takeIf { it.isNotBlank() } ?: dispatchId)
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                sending = false,
                                off = result.error.isOff,
                                error = result.error.dispatchMessage("Couldn't send your request. Try again."),
                            )
                        }
                }
            }
        }

        companion object {
            const val HOME_ID_KEY = "homeId"
        }
    }
