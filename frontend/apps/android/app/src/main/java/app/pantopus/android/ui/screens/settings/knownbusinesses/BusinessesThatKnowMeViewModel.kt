package app.pantopus.android.ui.screens.settings.knownbusinesses

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessThatKnowsMeDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface BusinessesThatKnowMeUiState {
    data object Loading : BusinessesThatKnowMeUiState

    data class Loaded(val businesses: List<BusinessThatKnowsMeDto>, val note: String?) : BusinessesThatKnowMeUiState

    /** The switch is off for this person: nothing to show (the Privacy row is hidden too). */
    data object Off : BusinessesThatKnowMeUiState

    data class Error(val message: String) : BusinessesThatKnowMeUiState
}

/**
 * "Businesses that know me" (board U1, Settings → Privacy): the businesses that keep a record of the person, each with
 * "Hide me". Hiding is the server's (`POST …/hide`, idempotent); the row then shows it hidden, and the server's own
 * sentence says what changed.
 */
@HiltViewModel
class BusinessesThatKnowMeViewModel
    @Inject
    constructor(
        private val money: BusinessMoneyRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<BusinessesThatKnowMeUiState>(BusinessesThatKnowMeUiState.Loading)
        val state: StateFlow<BusinessesThatKnowMeUiState> = _state.asStateFlow()

        /** The business the confirmation sheet is about; null when it's closed. */
        private val _confirming = MutableStateFlow<BusinessThatKnowsMeDto?>(null)
        val confirming: StateFlow<BusinessThatKnowsMeDto?> = _confirming.asStateFlow()

        private val _hiding = MutableStateFlow(false)
        val hiding: StateFlow<Boolean> = _hiding.asStateFlow()

        private val _hideError = MutableStateFlow<String?>(null)
        val hideError: StateFlow<String?> = _hideError.asStateFlow()

        /** The server's "You're removed from …" sentence, once per hide. */
        private val _message = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val message: SharedFlow<String> = _message.asSharedFlow()

        fun load() {
            if (_state.value !is BusinessesThatKnowMeUiState.Loaded) _state.value = BusinessesThatKnowMeUiState.Loading
            viewModelScope.launch {
                _state.value =
                    when (val result = money.businessesThatKnowMe()) {
                        is NetworkResult.Success -> BusinessesThatKnowMeUiState.Loaded(result.data.businesses, result.data.note)
                        is NetworkResult.Failure ->
                            if (result.error == NetworkError.NotFound) {
                                BusinessesThatKnowMeUiState.Off
                            } else {
                                BusinessesThatKnowMeUiState.Error(result.error.moneyMessage("Couldn't load the businesses that know you."))
                            }
                    }
            }
        }

        fun askToHide(business: BusinessThatKnowsMeDto) {
            _hideError.value = null
            _confirming.value = business
        }

        fun dismissConfirmation() {
            if (_hiding.value) return
            _confirming.value = null
            _hideError.value = null
        }

        fun confirmHide() {
            val business = _confirming.value ?: return
            if (_hiding.value) return
            _hiding.value = true
            _hideError.value = null
            viewModelScope.launch {
                when (val result = money.hideFromBusiness(business.businessUserId)) {
                    is NetworkResult.Success -> {
                        val hiddenAt = result.data.hiddenAt
                        val current = _state.value as? BusinessesThatKnowMeUiState.Loaded
                        if (current != null) {
                            _state.value =
                                current.copy(
                                    businesses =
                                        current.businesses.map {
                                            if (it.businessUserId == business.businessUserId) {
                                                it.copy(hiddenAt = hiddenAt ?: it.hiddenAt)
                                            } else {
                                                it
                                            }
                                        },
                                )
                        }
                        _confirming.value = null
                        result.data.text?.let { _message.emit(it) }
                    }
                    is NetworkResult.Failure ->
                        _hideError.value = result.error.moneyMessage("Couldn't hide you from this business. Please try again.")
                }
                _hiding.value = false
            }
        }
    }
