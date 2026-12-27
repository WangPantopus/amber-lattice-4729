@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HeldPreferenceDto
import app.pantopus.android.data.api.models.deals.LearningPageResponse
import app.pantopus.android.data.api.models.deals.TouchedDealDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.LearningRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class LearningUi(
    val page: LearningPageResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The source, or what may be asked again, that is being saved. */
    val busy: String? = null,
    /** What didn't work, or what did where nothing on the page shows it. */
    val problem: String? = null,
    val said: String? = null,
    /** Nobody can say what became of the last tap: the next page that is read does. */
    val unsure: Boolean = false,
    /** What became of the suggestion, in its place: only until something else is changed here. */
    val answered: String? = null,
    /** After a source was turned off: what came from it, and what rested on it. */
    val held: List<HeldPreferenceDto> = emptyList(),
    val touched: List<TouchedDealDto> = emptyList(),
) {
    override fun toString(): String = "Learning"
}

/**
 * "What I can learn from" (drawing 65; docs/product/deal-agent/10-learning-contract.md, section 2). Each source is off at first and
 * turned on by itself. A toggle moves once the server has it; otherwise it stays, and the page says so.
 */
@HiltViewModel
class LearningViewModel
    @Inject
    constructor(
        private val learning: LearningRepository,
        private val switch: LearningSwitch,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(LearningUi())
        val ui: StateFlow<LearningUi> = _ui.asStateFlow()

        fun load() {
            // An answer that is on its way would be older than what is being saved.
            if (_ui.value.busy != null) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): LearningPageResponse? =
            when (val result = learning.page()) {
                is NetworkResult.Success ->
                    result.data.also { now ->
                        _ui.update {
                            it.copy(
                                page = now,
                                loading = false,
                                failed = false,
                                problem = it.problem.takeUnless { _ -> it.unsure },
                                unsure = false,
                            )
                        }
                    }
                is NetworkResult.Failure -> {
                    if (result.error.isLearningOff) switch.refresh()
                    _ui.update { it.copy(loading = false, failed = it.page == null) }
                    null
                }
            }

        /** Back from another page: what became of the last answer may not be true any more, it can be forgotten there. */
        fun returned() {
            _ui.update { it.copy(answered = null) }
            load()
        }

        /** The suggestion was answered: the server has none now. */
        fun answered(choice: String) {
            _ui.update { it.copy(answered = answeredWords(choice), problem = null, said = null) }
            load()
        }

        fun turn(
            source: String,
            on: Boolean,
        ) = save(source, went = { now -> now.sources.firstOrNull { it.id == source }?.on == on }) { learning.turn(source, on) }

        fun askAgain(id: String) =
            save(id, went = { now -> now.declined.none { it.id == id } }, said = LearningWords.MAY_ASK) { learning.askAgainAbout(id) }

        /** [went]: whether the page as it is now says that it did, when only its answer got lost. */
        private fun save(
            what: String,
            went: (LearningPageResponse) -> Boolean,
            said: String? = null,
            send: suspend () -> NetworkResult<LearningPageResponse>,
        ) {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(busy = what, problem = null, said = null, answered = null, unsure = false) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val result = send()) {
                        is NetworkResult.Success ->
                            _ui.update {
                                it.copy(
                                    page = result.data,
                                    busy = null,
                                    said = said,
                                    held = result.data.held.orEmpty(),
                                    touched = result.data.touched.orEmpty(),
                                )
                            }
                        is NetworkResult.Failure -> {
                            val now = read()
                            val problem =
                                when {
                                    !result.error.isUnheard -> result.error.message
                                    now == null -> DealWords.UNHEARD
                                    went(now) -> null
                                    else -> LearningWords.NOTHING_CHANGED
                                }
                            _ui.update {
                                it.copy(
                                    busy = null,
                                    problem = problem,
                                    said = said.takeIf { problem == null },
                                    unsure = result.error.isUnheard && now == null,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
