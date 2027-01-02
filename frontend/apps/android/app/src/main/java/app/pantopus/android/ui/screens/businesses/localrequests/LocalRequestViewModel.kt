package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.localrequests.LocalRequestDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.data.businesses.moneyMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class LocalRequestUi(
    val loading: Boolean = true,
    val lead: LocalRequestDto? = null,
    /** It couldn't be read; null with no [lead] means that it isn't open any more. */
    val failure: String? = null,
    val passing: Boolean = false,
    val passProblem: String? = null,
    /** Answered, passed on or gone: the page closes. */
    val over: Boolean = false,
)

/** One local request of a business: read from the list it was opened from, answered with a quote or passed on. */
@HiltViewModel
class LocalRequestViewModel
    @Inject
    constructor(
        private val repo: LocalRequestsRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        val businessId: String = savedStateHandle[LocalRequestPages.BUSINESS_KEY] ?: ""
        private val gigId: String = savedStateHandle[LocalRequestPages.GIG_KEY] ?: ""
        private val _ui = MutableStateFlow(LocalRequestUi())
        val ui: StateFlow<LocalRequestUi> = _ui.asStateFlow()

        init {
            load()
        }

        fun load() {
            _ui.value = LocalRequestUi()
            viewModelScope.launch {
                _ui.value =
                    when (val result = repo.lead(businessId, gigId)) {
                        is NetworkResult.Success -> LocalRequestUi(loading = false, lead = result.data)
                        is NetworkResult.Failure ->
                            LocalRequestUi(loading = false, failure = result.error.moneyMessage("We couldn’t load this."))
                    }
            }
        }

        fun clearPassProblem() = _ui.update { it.copy(passProblem = null) }

        /** Nobody is told. */
        fun pass(reason: String?) {
            if (_ui.value.passing) return
            _ui.update { it.copy(passing = true, passProblem = null) }
            viewModelScope.launch {
                val result = repo.pass(businessId, gigId, reason)
                _ui.update {
                    when (result) {
                        is NetworkResult.Success -> it.copy(passing = false, over = true)
                        is NetworkResult.Failure ->
                            it.copy(passing = false, passProblem = result.error.moneyMessage("We couldn’t save that. Please try again."))
                    }
                }
            }
        }

        fun quoteSent() = leave("Quote sent.", good = true)

        /** It closed meanwhile, or was answered by somebody else here. */
        fun gone(words: String) = leave(words, good = false)

        private fun leave(
            words: String,
            good: Boolean,
        ) {
            repo.say(businessId, LocalRequestsRepository.Said(words, good))
            _ui.update { it.copy(over = true) }
        }
    }
