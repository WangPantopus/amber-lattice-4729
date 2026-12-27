@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.saved

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.saved.SavedCategoryDto
import app.pantopus.android.data.api.models.saved.SavedItemDto
import app.pantopus.android.data.api.models.saved.SavedPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.saved.SavedRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A row taken off: it stays in its place, so nothing moves under a finger, with the way back on it. */
data class SavedTaken(
    val undo: String? = null,
)

data class SavedUi(
    /** The category on screen; null for everything. */
    val category: String? = null,
    val words: String = "",
    val items: List<SavedItemDto> = emptyList(),
    val categories: List<SavedCategoryDto> = emptyList(),
    val total: Int = 0,
    val next: String? = null,
    val taken: Map<String, SavedTaken> = emptyMap(),
    /** Nothing of this category or these words has been read yet. */
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val failed: Boolean = false,
    val moreFailed: Boolean = false,
    /** What didn't work, said once. */
    val problem: String? = null,
)

/**
 * Saved: everything a person saved, newest save first, one category at a time or all together. It reads again every
 * time it shows, so something saved or unsaved on a page it opened is right on the way back.
 */
@HiltViewModel
class SavedViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val repo: SavedRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(SavedUi(category = savedStateHandle.get<String>(CATEGORY_KEY)?.ifBlank { null }))
        val ui: StateFlow<SavedUi> = _ui.asStateFlow()

        private var reading: Job? = null
        private var typing: Job? = null

        fun load() = read(asked = false)

        fun refresh() = read(asked = true)

        fun pick(category: String?) {
            if (category == _ui.value.category) return
            startOver { it.copy(category = category) }
        }

        fun find(words: String) {
            _ui.update { it.copy(words = words) }
            typing?.cancel()
            typing =
                viewModelScope.launch {
                    delay(TYPING_MILLIS)
                    startOver { it }
                }
        }

        private fun startOver(change: (SavedUi) -> SavedUi) {
            _ui.update { change(it).copy(items = emptyList(), next = null, loading = true, failed = false) }
            read(asked = false)
        }

        private fun read(asked: Boolean) {
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val was = _ui.value
                    if (asked) _ui.update { it.copy(refreshing = true) }
                    // As many as are on screen already, so coming back from the twentieth keeps the place.
                    val limit = was.items.size.coerceIn(SavedRepository.PAGE, MOST_AT_ONCE)
                    when (val result = repo.list(category = was.category, limit = limit, words = was.words.trim())) {
                        is NetworkResult.Success -> take(result.data, startsOver = true)
                        is NetworkResult.Failure ->
                            _ui.update {
                                it.copy(
                                    loading = false,
                                    refreshing = false,
                                    failed = it.loading,
                                    problem = if (asked && !it.loading) "Couldn't refresh. Try again." else it.problem,
                                )
                            }
                    }
                }
        }

        fun loadMore() {
            val was = _ui.value
            val cursor = was.next ?: return
            if (reading?.isActive == true || was.moreFailed) return
            reading =
                viewModelScope.launch {
                    when (val result = repo.list(was.category, cursor, words = was.words.trim())) {
                        is NetworkResult.Success -> take(result.data, startsOver = false)
                        is NetworkResult.Failure -> _ui.update { it.copy(moreFailed = true) }
                    }
                }
        }

        fun retryMore() {
            _ui.update { it.copy(moreFailed = false) }
            loadMore()
        }

        private fun take(
            page: SavedPageDto,
            startsOver: Boolean,
        ) {
            _ui.update { ui ->
                val before = if (startsOver) emptyList() else ui.items
                val known = before.mapTo(HashSet()) { it.key }
                val items = before + page.items.filter { it.key !in known }
                ui.copy(
                    items = items,
                    categories = page.categories,
                    total = page.total,
                    next = page.nextCursor,
                    taken = if (startsOver) emptyMap() else ui.taken,
                    // Nothing found yet in what was looked through, and there is more of it.
                    loading = items.isEmpty() && page.nextCursor != null,
                    refreshing = false,
                    failed = false,
                    moreFailed = false,
                )
            }
            if (_ui.value.loading) {
                viewModelScope.launch {
                    reading?.join()
                    loadMore()
                }
            }
        }

        fun remove(item: SavedItemDto) {
            if (item.key in _ui.value.taken) return
            _ui.update { it.withTaken(item, SavedTaken()).counting(item, -1) }
            viewModelScope.launch {
                when (val result = repo.remove(item.kind, item.id)) {
                    is NetworkResult.Success ->
                        // Read again meanwhile: the list no longer has it.
                        _ui.update { if (item.key in it.taken) it.withTaken(item, SavedTaken(result.data.undo)) else it }
                    is NetworkResult.Failure ->
                        _ui.update {
                            val back = if (item.key in it.taken) it.withoutTaken(item).counting(item, 1) else it
                            back.copy(problem = SavedDoor.NOT_REMOVED)
                        }
                }
            }
        }

        fun putBack(item: SavedItemDto) {
            val token = _ui.value.taken[item.key]?.undo ?: return
            _ui.update { it.withTaken(item, SavedTaken()) }
            viewModelScope.launch {
                when (repo.undo(token)) {
                    is NetworkResult.Success ->
                        _ui.update { if (item.key in it.taken) it.withoutTaken(item).counting(item, 1) else it }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(problem = "Couldn't put it back. Save it again from its own page.") }
                }
            }
        }

        fun problemShown() = _ui.update { it.copy(problem = null) }

        private fun SavedUi.withTaken(
            item: SavedItemDto,
            how: SavedTaken,
        ) = copy(taken = taken + (item.key to how))

        private fun SavedUi.withoutTaken(item: SavedItemDto) = copy(taken = taken - item.key)

        /** One that comes to nothing stays while its row does. */
        private fun SavedUi.counting(
            item: SavedItemDto,
            change: Int,
        ) = copy(
            total = (total + change).coerceAtLeast(0),
            categories = categories.map { if (it.key == item.category) it.copy(count = (it.count + change).coerceAtLeast(0)) else it },
        )

        companion object {
            const val CATEGORY_KEY = "category"
            private const val TYPING_MILLIS = 300L
            private const val MOST_AT_ONCE = 60
        }
    }
