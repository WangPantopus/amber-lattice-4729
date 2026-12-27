package app.pantopus.android.ui.screens.place.privacy

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.identity.HomeMirrorDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.identity.IdentityCenterRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

const val PRIVACY_MIRROR_HOME_ID_KEY = "homeId"

/** The four lines of the promise, verbatim from the web `PrivacyPromise`. */
val PRIVACY_PROMISE_LINES: List<String> =
    listOf(
        "Others see a first name, a last initial and a street at most. Never a house number or unit.",
        "We never sell your address or use it for ads.",
        "Verifying never asks for your GPS. It works by mail, a landlord, or a document you choose.",
        "Verification documents are seen only by Pantopus, never by others, and deleted once your claim is decided.",
    )

/**
 * The privacy mirror (Wedge v2 §2): the member's home exactly as a
 * neighbor outside the household sees it, from the real serializer.
 */
@HiltViewModel
class PlacePrivacyMirrorViewModel
    @Inject
    constructor(
        private val repository: IdentityCenterRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String =
            requireNotNull(savedStateHandle[PRIVACY_MIRROR_HOME_ID_KEY]) {
                "PlacePrivacyMirrorViewModel requires a '$PRIVACY_MIRROR_HOME_ID_KEY' nav arg."
            }
        private val _state = MutableStateFlow<PrivacyMirrorUiState>(PrivacyMirrorUiState.Loading)
        val state: StateFlow<PrivacyMirrorUiState> = _state.asStateFlow()

        private var readJob: Job? = null

        fun load() = refresh()

        fun suspendContent() {
            readJob?.cancel()
            _state.value = PrivacyMirrorUiState.Loading
        }

        fun refresh() {
            readJob?.cancel()
            _state.value = PrivacyMirrorUiState.Loading
            readJob =
                viewModelScope.launch {
                    _state.value =
                        when (val r = repository.homeMirror(homeId)) {
                            is NetworkResult.Success -> PrivacyMirrorUiState.Loaded(r.data)
                            // Only a refusal is about membership; anything else (offline, a server error) can be retried.
                            is NetworkResult.Failure ->
                                if (r.error is NetworkError.Forbidden) {
                                    PrivacyMirrorUiState.Error("We couldn't load the preview. Only a member of this home can see it.")
                                } else {
                                    PrivacyMirrorUiState.Error("We couldn't load the preview. Check your connection and try again.")
                                }
                        }
                }
        }
    }

sealed interface PrivacyMirrorUiState {
    data object Loading : PrivacyMirrorUiState

    data class Loaded(val mirror: HomeMirrorDto) : PrivacyMirrorUiState

    data class Error(val message: String) : PrivacyMirrorUiState
}
