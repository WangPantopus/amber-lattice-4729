@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.marketplace

import app.pantopus.android.data.api.models.listings.SaveItemSearchBody
import app.pantopus.android.data.api.models.listings.SavedItemSearchDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.ui.components.ToastMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** The searches for items a person saved, and saving, changing and deleting the one the Marketplace shows. */
class SavedItemSearches(
    private val repo: ListingsRepository,
    private val scope: CoroutineScope,
) {
    private val _all = MutableStateFlow<List<SavedItemSearchDto>>(emptyList())
    val all: StateFlow<List<SavedItemSearchDto>> = _all.asStateFlow()

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    /** Why the last try didn't work, for the sheet that is still open. */
    private val _problem = MutableStateFlow<String?>(null)
    val problem: StateFlow<String?> = _problem.asStateFlow()

    private val _toast = MutableStateFlow<ToastMessage?>(null)
    val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

    /** What is saved already. When it can't be read, "Save this search" stays: saving twice keeps one. */
    fun read() {
        scope.launch {
            val answer = repo.savedItemSearches()
            if (answer is NetworkResult.Success) _all.value = answer.data.searches
        }
    }

    fun save(
        search: ItemSearch,
        area: SearchArea,
        miles: Double,
        tells: Boolean,
        onDone: () -> Unit,
    ) = change(failed = "Couldn't save this search. Try again.", onDone = onDone) {
        val body = SaveItemSearchBody(search.words, search.filters.copy(radiusMiles = null), area.latitude, area.longitude, miles, tells)
        when (val answer = repo.saveItemSearch(body)) {
            is NetworkResult.Failure -> answer.error
            is NetworkResult.Success -> {
                _all.value = listOf(answer.data.search) + _all.value.filter { it.id != answer.data.search.id }
                _toast.value = ToastMessage(if (tells) SAVED_WITH_ALERTS else SAVED)
                null
            }
        }
    }

    fun delete(
        id: String,
        onDone: () -> Unit,
    ) = change(failed = "Couldn't delete this search. Try again.", onDone = onDone) {
        when (val answer = repo.deleteItemSearch(id)) {
            is NetworkResult.Failure -> answer.error
            is NetworkResult.Success -> {
                _all.value = _all.value.filter { it.id != id }
                _toast.value = ToastMessage(DELETED)
                null
            }
        }
    }

    fun dismissToast() {
        _toast.value = null
    }

    fun forgetProblem() {
        _problem.value = null
    }

    private fun change(
        failed: String,
        onDone: () -> Unit,
        ask: suspend () -> NetworkError?,
    ) {
        if (_busy.value) return
        _busy.value = true
        _problem.value = null
        scope.launch {
            val error = ask()
            _busy.value = false
            // What the server says about the search itself ("You can keep up to 20…"); anything else in our own words.
            _problem.value = error?.let { problem -> problem.message.takeIf { problem.code == BAD_REQUEST } ?: failed }
            if (error == null) onDone()
        }
    }

    companion object {
        const val SAVED = "Search saved."
        const val SAVED_WITH_ALERTS = "Search saved. We'll tell you when a match is posted."
        const val DELETED = "Search and its alerts deleted"
        private const val BAD_REQUEST = 400
    }
}
