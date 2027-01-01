@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.insights

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.insights.InsightActionDto
import app.pantopus.android.data.api.models.insights.InsightPageDto
import app.pantopus.android.data.api.models.insights.InsightTabDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.insights.OwnInsightsRepository
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface InsightsUiState {
    data object Loading : InsightsUiState

    data class Loaded(
        val page: InsightPageDto,
        /** Another tab is being read: its path, marked at once while the page shown stays. */
        val turningTo: String? = null,
        /** The page couldn't be read again: when the one shown is from. */
        val staleSince: Long? = null,
        /** The button waiting for the server, by its kind. */
        val busy: String? = null,
    ) : InsightsUiState

    /** It was deleted, or it is someone else's. */
    data object Gone : InsightsUiState

    data object Failed : InsightsUiState
}

/** One page of a person's own insights, by the path the server knows it by. A tab is another page of the same screen. */
@HiltViewModel
class InsightsViewModel
    @Inject
    constructor(
        private val repository: OwnInsightsRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val _state = MutableStateFlow<InsightsUiState>(InsightsUiState.Loading)
        val state: StateFlow<InsightsUiState> = _state.asStateFlow()
        val isOnline = network.isOnline

        private val _path = MutableStateFlow(saved.get<String>(PATH_KEY).orEmpty().ifEmpty { MONEY })
        val path: StateFlow<String> = _path.asStateFlow()

        private val _message = MutableStateFlow<String?>(null)
        val message: StateFlow<String?> = _message.asStateFlow()
        private var readAt = 0L

        fun load() {
            val asked = _path.value
            viewModelScope.launch {
                when (val answer = repository.page(asked)) {
                    is NetworkResult.Success -> if (asked == _path.value) show(answer.data)
                    is NetworkResult.Failure -> if (asked == _path.value) failed(answer.error)
                }
            }
        }

        fun retry() {
            if (_state.value !is InsightsUiState.Loaded) _state.value = InsightsUiState.Loading
            load()
        }

        fun open(tab: InsightTabDto) {
            if (tab.path == _path.value) return
            _path.value = tab.path
            _state.update { (it as? InsightsUiState.Loaded)?.copy(turningTo = tab.path) ?: InsightsUiState.Loading }
            load()
        }

        /** The buttons that do their work here. False: it is for the screen to open something. */
        fun perform(action: InsightActionDto): Boolean {
            val shown = _state.value as? InsightsUiState.Loaded
            val id = action.id
            if (action.kind !in IN_PLACE) return false
            if (shown == null || id == null || shown.busy != null) return true
            _state.value = shown.copy(busy = action.kind)
            viewModelScope.launch {
                if (action.kind == "mark_solved") {
                    when (val done = repository.markSolved(id)) {
                        is NetworkResult.Success -> load()
                        is NetworkResult.Failure -> refused(done.error)
                    }
                } else {
                    when (val answer = repository.sayWhoCame(id, action.count.takeIf { action.kind == "came" })) {
                        is NetworkResult.Success -> show(answer.data)
                        is NetworkResult.Failure -> refused(answer.error)
                    }
                }
            }
            return true
        }

        fun messageShown() {
            _message.value = null
        }

        private fun show(page: InsightPageDto) {
            readAt = System.currentTimeMillis()
            _state.value = InsightsUiState.Loaded(page)
        }

        private fun refused(error: NetworkError) {
            _message.value = error.message
            _state.update { (it as? InsightsUiState.Loaded)?.copy(busy = null) ?: it }
        }

        private fun failed(error: NetworkError) {
            val shown = _state.value as? InsightsUiState.Loaded
            _state.value =
                when {
                    error is NetworkError.NotFound -> InsightsUiState.Gone
                    shown != null && shown.turningTo == null -> shown.copy(staleSince = readAt, busy = null)
                    else -> InsightsUiState.Failed
                }
        }

        companion object {
            const val PATH_KEY = "path"
            const val MONEY = "money?period=month"
            private val IN_PLACE = setOf("came", "came_skip", "mark_solved")
        }
    }
