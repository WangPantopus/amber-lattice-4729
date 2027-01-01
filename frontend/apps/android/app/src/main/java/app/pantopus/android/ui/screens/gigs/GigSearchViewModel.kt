@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.gigs.TaskSearchRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Render state for the Gig Search surface (P4.4). Mirrors the iOS
 * `GigSearchState`. `Idle` (blank query) maps to the shell's "recent"
 * phase; `Loading` to the typing-shimmer; `Error` replaces the phases
 * with its own Try again.
 */
sealed interface GigSearchUiState {
    data object Idle : GigSearchUiState

    data object Loading : GigSearchUiState

    data class Loaded(
        val rows: List<GigCardContent>,
        /** These are the last answer; the one for the words typed since is on its way. */
        val searching: Boolean = false,
        val hasMore: Boolean = false,
        val loadingMore: Boolean = false,
        val moreFailed: Boolean = false,
    ) : GigSearchUiState

    data object Empty : GigSearchUiState

    data class Error(
        val message: String,
    ) : GigSearchUiState
}

/**
 * Backs the Gig Search surface. Debounces the query 250ms, then hits
 * `GET /api/gigs?search=&category=` around where the feed looks, nearest
 * first, a page at a time ([TaskSearchRepository], as Search's Tasks tab).
 * Category chips narrow the same query.
 * Rows reuse [GigsFeedViewModel.projectCard] so results render identically
 * to the feed.
 */
@HiltViewModel
class GigSearchViewModel
    @Inject
    constructor(
        private val tasks: TaskSearchRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<GigSearchUiState>(GigSearchUiState.Idle)
        val state: StateFlow<GigSearchUiState> = _state.asStateFlow()

        private val _query = MutableStateFlow("")
        val query: StateFlow<String> = _query.asStateFlow()

        private val _activeCategory = MutableStateFlow(GigsCategory.All)
        val activeCategory: StateFlow<GigsCategory> = _activeCategory.asStateFlow()

        private var searchJob: Job? = null
        private var nextOffset = 0

        fun onQueryChange(text: String) {
            val sameWords = text.trim() == _query.value.trim()
            _query.value = text
            // A space at the end asks nothing new.
            if (!sameWords) scheduleSearch()
        }

        /** Try again after a search that failed. */
        fun retry() {
            if (_query.value.isBlank()) return
            searchJob?.cancel()
            _state.value = GigSearchUiState.Loading
            searchJob = viewModelScope.launch { search() }
        }

        /** Chip tap — re-issues the search immediately when there's an
         *  active query; otherwise just records the filter. */
        fun selectCategory(category: GigsCategory) {
            if (_activeCategory.value == category) return
            searchJob?.cancel()
            _activeCategory.value = category
            if (_query.value.isBlank()) return
            _state.value = GigSearchUiState.Loading
            searchJob = viewModelScope.launch { search() }
        }

        private fun scheduleSearch() {
            searchJob?.cancel()
            val trimmed = _query.value.trim()
            if (trimmed.isEmpty()) {
                _state.value = GigSearchUiState.Idle
                return
            }
            // What the letters before found stays until these words are answered, so the list doesn't blink.
            _state.value = kept() ?: GigSearchUiState.Loading
            searchJob =
                viewModelScope.launch {
                    delay(DEBOUNCE_MS)
                    search()
                }
        }

        private fun kept(): GigSearchUiState.Loaded? =
            (_state.value as? GigSearchUiState.Loaded)?.copy(searching = true, hasMore = false, loadingMore = false, moreFailed = false)

        /**
         * Immediate (non-debounced) fetch for the current query +
         * category. The screen drives the debounced [scheduleSearch]; this
         * is the seam tests exercise directly.
         */
        suspend fun search() {
            val trimmed = _query.value.trim()
            if (trimmed.isEmpty()) {
                _state.value = GigSearchUiState.Idle
                return
            }
            _state.value = kept() ?: GigSearchUiState.Loading
            when (val result = tasks.page(trimmed, categoryKey())) {
                is NetworkResult.Success -> {
                    val gigs = result.data.gigs
                    nextOffset = gigs.size
                    _state.value =
                        if (gigs.isEmpty()) {
                            GigSearchUiState.Empty
                        } else {
                            GigSearchUiState.Loaded(
                                rows = gigs.map { GigsFeedViewModel.projectCard(it) },
                                hasMore = result.data.hasMorePages(offset = 0, limit = TaskSearchRepository.PAGE_SIZE),
                            )
                        }
                }
                is NetworkResult.Failure -> {
                    _state.value = GigSearchUiState.Error(result.error.displayMessage("Couldn't load search."))
                }
            }
        }

        /** The end of the list is on screen: its next page. One that can't be read waits for a tap. */
        fun loadMore() {
            val loaded = _state.value as? GigSearchUiState.Loaded ?: return
            if (!loaded.hasMore || loaded.loadingMore || loaded.searching) return
            _state.value = loaded.copy(loadingMore = true, moreFailed = false)
            val offset = nextOffset
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    when (val result = tasks.page(_query.value.trim(), categoryKey(), offset = offset)) {
                        is NetworkResult.Success -> {
                            nextOffset = offset + result.data.gigs.size
                            val more = result.data.gigs.map { GigsFeedViewModel.projectCard(it) }
                            _state.value =
                                loaded.copy(
                                    rows = (loaded.rows + more).distinctBy { it.id },
                                    hasMore = more.isNotEmpty() && result.data.hasMorePages(offset, TaskSearchRepository.PAGE_SIZE),
                                    moreFailed = false,
                                )
                        }
                        is NetworkResult.Failure -> _state.value = loaded.copy(moreFailed = true)
                    }
                }
        }

        private fun categoryKey(): String? = _activeCategory.value.takeIf { it != GigsCategory.All }?.key

        private companion object {
            const val DEBOUNCE_MS = 250L
        }
    }
