@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.PreferenceResponse
import app.pantopus.android.data.api.models.deals.TouchedDealDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.LearningRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class PreferenceUi(
    val page: PreferenceResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** It isn't remembered any more: forgotten on another device. */
    val gone: Boolean = false,
    /** What is being saved: [EDIT], [KEEP] or [FORGET]. */
    val busy: String? = null,
    val problem: String? = null,
    /** The choice that is being made, while the editor is open. */
    val editing: String? = null,
    /** After a change: the searches that rest on it. */
    val touched: List<TouchedDealDto> = emptyList(),
    /** Forgotten here: what that touched. */
    val forgotten: List<TouchedDealDto>? = null,
) {
    override fun toString(): String = "PreferencePage"

    companion object {
        const val EDIT = "edit"
        const val KEEP = "keep"
        const val FORGET = "forget"
    }
}

/**
 * One remembered preference (08B, drawings 72 and 73; docs/product/deal-agent/10-learning-contract.md, sections 5 and 7): why it is
 * there, where it is used, what forgetting it changes, and what it changed. It never allowed anything, so forgetting it takes
 * nothing back.
 */
@HiltViewModel
class PreferenceViewModel
    @Inject
    constructor(
        private val learning: LearningRepository,
        private val switch: LearningSwitch,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val memoryId: String = checkNotNull(saved[MEMORY_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(PreferenceUi())
        val ui: StateFlow<PreferenceUi> = _ui.asStateFlow()

        fun load() {
            if (_ui.value.busy != null || _ui.value.forgotten != null) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch {
                when (val result = learning.preference(memoryId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(page = result.data, loading = false, failed = false, gone = false) }
                    is NetworkResult.Failure -> {
                        val gone = result.error.isGone
                        if (result.error.isLearningOff) switch.refresh()
                        _ui.update {
                            it.copy(loading = false, gone = gone, failed = !gone && it.page == null, page = if (gone) null else it.page)
                        }
                    }
                }
            }
        }

        fun openEditor() =
            _ui.update { ui ->
                ui.copy(
                    editing =
                        ui.page?.edit?.choices?.firstOrNull {
                            it.chosen
                        }?.value.orEmpty(),
                    problem = null,
                )
            }

        fun choose(value: String) = _ui.update { it.copy(editing = value) }

        fun closeEditor() = _ui.update { it.copy(editing = null) }

        fun saveEdit() {
            val value = _ui.value.editing?.takeIf { it.isNotEmpty() } ?: return
            save(PreferenceUi.EDIT, went = { now -> now.edit?.choices?.any { it.chosen && it.value == value } == true }) {
                learning.edit(memoryId, value)
            }
        }

        fun keep() = save(PreferenceUi.KEEP, went = { it.state != PreferenceResponse.HELD }) { learning.keep(memoryId) }

        /** [went]: whether the page as it is now says that it did, when only its answer got lost. */
        private fun save(
            what: String,
            went: (PreferenceResponse) -> Boolean,
            send: suspend () -> NetworkResult<PreferenceResponse>,
        ) {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(busy = what, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val result = send()) {
                        is NetworkResult.Success ->
                            _ui.update { it.copy(page = result.data, busy = null, editing = null, touched = result.data.touched.orEmpty()) }
                        is NetworkResult.Failure -> {
                            val now = if (result.error.isUnheard) (learning.preference(memoryId) as? NetworkResult.Success)?.data else null
                            val problem =
                                when {
                                    !result.error.isUnheard -> result.error.message
                                    now == null -> LearningWords.CHECK_MEMORY
                                    went(now) -> null
                                    else -> LearningWords.NOTHING_CHANGED
                                }
                            _ui.update {
                                it.copy(
                                    page = now ?: it.page,
                                    busy = null,
                                    problem = problem,
                                    editing = it.editing.takeIf { problem != null },
                                )
                            }
                        }
                    }
                }
            }
        }

        fun forget() {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(busy = PreferenceUi.FORGET, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result = learning.forget(memoryId)
                    _ui.update {
                        when {
                            result is NetworkResult.Success -> it.copy(busy = null, forgotten = result.data.touched)
                            // Gone already, on another device.
                            result is NetworkResult.Failure && result.error.isGone -> it.copy(busy = null, forgotten = emptyList())
                            else ->
                                it.copy(
                                    busy = null,
                                    problem = (result as? NetworkResult.Failure)?.error?.said(LearningWords.CHECK_MEMORY),
                                )
                        }
                    }
                }
            }
        }

        companion object {
            const val MEMORY_KEY = "memoryId"
        }
    }
