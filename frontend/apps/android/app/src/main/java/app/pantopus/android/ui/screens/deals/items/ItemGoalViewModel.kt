@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.HouseholdDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemMatchDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.OfferNews
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.hold.HoursEnd
import app.pantopus.android.ui.screens.deals.hold.HoursSaid
import app.pantopus.android.ui.screens.deals.work.DealControls
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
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
    /** What became of the choice whose search it is: said under it, where it was pressed. */
    val homeSaid: String? = null,
    /** What became of taking the permission back, under it. */
    val permissionSaid: String? = null,
    /** What became of changing its hours, under them. */
    val hoursEnd: HoursEnd? = null,
    /** What was asked from this page, as the thing and the key: its button is gone, and the answer comes with a notice. */
    val asked: Set<String> = emptySet(),
) {
    /** The hours' row is gone: a card was held at once, or nothing is allowed any more. Then it is said on top. */
    val hoursEndAlone: HoursEnd? get() = hoursEnd.takeIf { goal != null && goal.permission?.hours == null }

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
        private val holds: HoldsRepository,
        private val switches: DealSwitches,
        private val news: OfferNews,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String = checkNotNull(saved[DEAL_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(ItemGoalUi(said = GoalSaid.take(dealId)))
        val ui: StateFlow<ItemGoalUi> = _ui.asStateFlow()

        private var reading: Job? = null
        private var following: Job? = null

        /** The page is in front, also after the hours' sheet over it. */
        fun shown() {
            _ui.update { it.copy(hoursEnd = HoursSaid.take()) }
            load()
        }

        /** While it is open: whatever happens to an offer can be about this search, and is read at once. */
        fun follow() {
            if (following?.isActive == true) return
            following =
                viewModelScope.launch {
                    news.offers.collect {
                        // A step that is under way reads the page itself.
                        if (_ui.value.working != null) return@collect
                        reading?.cancel()
                        reading = viewModelScope.launch { read() }
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
            following = null
        }

        fun load() {
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading = viewModelScope.launch { read() }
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
            // A read from before this step would show it as it was.
            reading?.cancel()
            _ui.update { it.copy(working = control.kind, said = null, permissionSaid = null, homeSaid = null, loading = false) }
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

        /** Shared with the people at home, or theirs alone again: at once, and the choice that stands is shown if it didn't work. */
        fun shareHome(shared: Boolean) {
            if (_ui.value.working != null) return
            reading?.cancel()
            _ui.update { it.copy(working = HOME, said = null, permissionSaid = null, homeSaid = null, loading = false) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer = items.shareHome(dealId, shared)
                    val error = (answer as? NetworkResult.Failure)?.error
                    // How it stands now, also when the page can't be read again.
                    if (answer is NetworkResult.Success) _ui.update { it.copy(goal = it.goal?.copy(household = answer.data)) }
                    val before = _ui.value.goal
                    read()
                    val now = _ui.value.goal
                    val stands = now?.household?.choice == HouseholdDto.HOME
                    // Only the answer may have been lost: the page as it was just read says whether it happened.
                    val happened = error == null || (error.isUnheard && now !== before && stands == shared)
                    val refused = error?.takeUnless { happened }?.let(::wordsFor)
                    _ui.update { it.copy(working = null, homeSaid = refused ?: JUST_YOURS.takeIf { !shared && !stands }) }
                }
            }
        }

        /** What they allowed for this search is over at once; an answer that got lost is looked up. */
        fun takeBack() {
            if (_ui.value.working != null) return
            reading?.cancel()
            _ui.update { it.copy(working = PERMISSION, permissionSaid = null, said = null, homeSaid = null, loading = false) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer = holds.takeBack(dealId)
                    // How it stands now, also when the page can't be read again.
                    if (answer is NetworkResult.Success) _ui.update { it.copy(goal = it.goal?.copy(permission = answer.data)) }
                    val before = _ui.value.goal
                    read()
                    val now = _ui.value.goal
                    val error = (answer as? NetworkResult.Failure)?.error
                    val happened = error == null || (error.isUnheard && now !== before && now?.permission?.stands != true)
                    _ui.update { it.copy(working = null, permissionSaid = error?.takeUnless { happened }?.let(::wordsFor)) }
                }
            }
        }

        /** One thing the listing doesn't say, asked of its seller for them. */
        fun ask(
            match: ItemMatchDto,
            key: String,
        ) {
            val thing = match.thing ?: return
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = ASK, said = null, permissionSaid = null) }
            viewModelScope.launch {
                val answer = items.ask(thing, listOf(key))
                read()
                val refused = (answer as? NetworkResult.Failure)?.error?.let(::wordsFor)
                _ui.update {
                    it.copy(
                        working = null,
                        said = refused,
                        asked = if (refused == null) it.asked + "${thing.key}:$key" else it.asked,
                    )
                }
            }
        }

        private fun wordsFor(error: NetworkError): String = if (error.isUnheard) DealWords.UNHEARD else error.message

        companion object {
            const val DEAL_KEY = "dealId"
            const val ASK = "ask"
            private const val HOME = "home"
            private const val PERMISSION = "permission"
        }
    }
