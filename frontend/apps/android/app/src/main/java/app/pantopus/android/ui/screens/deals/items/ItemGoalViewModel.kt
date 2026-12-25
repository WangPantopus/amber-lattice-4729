@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemMatchDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.work.DealControls
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class ItemGoalUi(
    val goal: ItemGoalDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val gone: Boolean = false,
    /** Deleted here: the page closes. */
    val closed: Boolean = false,
    /** What is being saved: a control's kind, or [ItemGoalViewModel.ASK]. */
    val working: String? = null,
    val said: String? = null,
) {
    override fun toString(): String = "ItemGoalUi"
}

/**
 * The page of a goal about an item (docs/product/deal-agent/07-items-contract.md, sections 7 and 8): what fits a buyer's search,
 * or what Pantopus does with a seller's offers. Pausing and stopping count only once the server has said so.
 */
@HiltViewModel
class ItemGoalViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val deals: DealsRepository,
        private val switches: DealSwitches,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String = checkNotNull(saved[DEAL_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(ItemGoalUi())
        val ui: StateFlow<ItemGoalUi> = _ui.asStateFlow()

        fun load() {
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val answer = items.goal(dealId)) {
                is NetworkResult.Success ->
                    _ui.update { it.copy(goal = answer.data, loading = false, failed = false, gone = false) }
                is NetworkResult.Failure -> {
                    val gone = answer.error == NetworkError.NotFound
                    if (gone) switches.refresh()
                    _ui.update {
                        it.copy(loading = false, failed = !gone && it.goal == null, gone = gone, goal = it.goal.takeUnless { gone })
                    }
                }
            }
        }

        fun run(control: AICareControlDto) {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = control.kind, said = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer: NetworkResult<Any>? =
                        when (control.kind) {
                            DealControls.PAUSE -> deals.pause(dealId)
                            DealControls.END -> deals.end(dealId)
                            DealControls.DELETE -> deals.delete(dealId)
                            else -> null
                        }
                    val error = (answer as? NetworkResult.Failure)?.error
                    val deleted = control.kind == DealControls.DELETE && (error == null || error == NetworkError.NotFound)
                    if (!deleted) read()
                    _ui.update { it.copy(working = null, closed = deleted, said = error?.takeUnless { deleted }?.let(::wordsFor)) }
                }
            }
        }

        /** What a listing doesn't say, asked of its seller with one tap. */
        fun ask(match: ItemMatchDto) {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = ASK, said = null) }
            viewModelScope.launch {
                val answer = items.ask(match.listingId, match.missing.map { it.key })
                read()
                val said =
                    when (answer) {
                        is NetworkResult.Success -> answer.data.singleOrNull()?.line ?: "Asked. You’ll hear when the seller answers."
                        is NetworkResult.Failure -> wordsFor(answer.error)
                    }
                _ui.update { it.copy(working = null, said = said) }
            }
        }

        private fun wordsFor(error: NetworkError): String = if (error.isUnheard) DealWords.UNHEARD else error.message

        companion object {
            const val DEAL_KEY = "dealId"
            const val ASK = "ask"
        }
    }
