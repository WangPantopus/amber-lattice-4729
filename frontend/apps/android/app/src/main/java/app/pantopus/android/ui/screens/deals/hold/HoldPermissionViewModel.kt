@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.CardHoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldLabelsDto
import app.pantopus.android.data.api.models.deals.HoldPermissionDto
import app.pantopus.android.data.api.models.deals.HoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldWordsDto
import app.pantopus.android.data.api.models.deals.HoldYes
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.data.deals.dealCode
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

/**
 * One yes after the other: one match (07A), one hold on one card (07B), and the exact words before they prove who they are. For a
 * task the first yes was "Handle everything" itself, and the page begins with the card.
 */
enum class HoldStep { Reserve, Card, Hours, Words }

data class HoldPermissionUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The switch is off, or the search isn't there any more. */
    val gone: Boolean = false,
    val sheet: HoldSheetDto? = null,
    val step: HoldStep = HoldStep.Reserve,
    val draft: HoldDraft = HoldDraft(),
    /** What they are about to allow, word for word, and what it was asked for. */
    val words: HoldWordsDto? = null,
    val asked: HoldYes? = null,
    val working: Boolean = false,
    val problem: String? = null,
    /** What became of changing the hours of what stands. */
    val hoursEnd: HoursEnd? = null,
    /** Allowed, or taken back: the search's own page says it. */
    val done: Boolean = false,
) {
    /** The hours are being chosen. */
    val hoursToChoose: CardHoldSheetDto? get() = sheet?.takeIf { step == HoldStep.Hours && it.blocked == null && !gone }?.hold

    val labels: HoldLabelsDto get() = sheet?.labels ?: HoldLabelsDto()

    /** Back from here leaves the page. */
    val isFirst: Boolean get() = step == sheet.first

    override fun toString(): String = "HoldPermissionUi($step)"
}

private val HoldSheetDto?.first: HoldStep get() = if (this != null && reserve == null) HoldStep.Card else HoldStep.Reserve

/**
 * The two yeses of a buyer, and the second one of a poster (21-hiring-hold-contract.md; docs/product/deal-agent/13-spending-rules.md, section 5; 09-commitment-contract.md, sections 10.2 and
 * 10.3). Nothing is allowed before the server said so: an answer that got lost is looked up, never taken for a yes.
 */
@HiltViewModel
class HoldPermissionViewModel
    @Inject
    constructor(
        private val holds: HoldsRepository,
        private val proof: HoldProof,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val dealId: String = checkNotNull(saved[DEAL_KEY])

        /** The task it is for, where the page was opened from one. */
        val gigId: String? = saved[GIG_KEY]
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HoldPermissionUi())
        val ui: StateFlow<HoldPermissionUi> = _ui.asStateFlow()

        /** The page is in front, also after the hours' sheet over it. */
        fun shown() {
            _ui.update { it.copy(hoursEnd = HoursSaid.take()) }
            load()
        }

        /** Also on coming back: a card may have been added, and the search may be another one by now. */
        fun load() {
            if (_ui.value.working) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): HoldSheetDto? {
            val answer = holds.sheet(dealId)
            _ui.update { now ->
                when (answer) {
                    is NetworkResult.Success -> now.with(answer.data)
                    is NetworkResult.Failure -> {
                        val gone = answer.error == NetworkError.NotFound
                        now.copy(loading = false, gone = gone, failed = !gone && now.sheet == null)
                    }
                }
            }
            return (answer as? NetworkResult.Success)?.data
        }

        private fun HoldPermissionUi.with(read: HoldSheetDto): HoldPermissionUi {
            val same = sheet?.revision == read.revision
            val kept = copy(loading = false, failed = false, gone = false, sheet = read)
            return when {
                // What was ticked was for the search as it was.
                !same ->
                    kept.copy(
                        step = read.first,
                        draft = HoldDraft.of(read.hold),
                        words = null,
                        asked = null,
                        problem = read.changed.takeIf { sheet != null },
                    )
                read.hold.cards.none { it.id == draft.cardId && it.can } ->
                    kept.copy(draft = draft.copy(cardId = HoldDraft.of(read.hold).cardId))
                else -> kept
            }
        }

        fun change(draft: HoldDraft) = _ui.update { it.copy(draft = draft, problem = null) }

        fun go(step: HoldStep) = _ui.update { it.copy(step = step, words = null, asked = null, problem = null) }

        /** One step back; false on the first: then the page is left. */
        fun back(): Boolean {
            val now = _ui.value
            if (now.working) return true
            if (now.isFirst) return false
            when (now.step) {
                HoldStep.Reserve -> Unit
                HoldStep.Card -> go(HoldStep.Reserve)
                HoldStep.Hours, HoldStep.Words -> go(HoldStep.Card)
            }
            return true
        }

        /** The words for what is chosen. [holds]: with one hold; else "Ask me before any hold". Nothing is allowed by reading them. */
        fun readWords(withHold: Boolean) {
            val now = _ui.value
            val sheet = now.sheet ?: return
            if (now.working) return
            val choice = if (withHold) now.draft.choice(sheet.hold) ?: return else null
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch { askWords(HoldYes(sheet.revision, choice)) }
        }

        private suspend fun askWords(
            chosen: HoldYes,
            /** Said over the words, when they are read once more. */
            said: String? = null,
        ) {
            when (val answer = holds.words(dealId, chosen)) {
                is NetworkResult.Success ->
                    _ui.update {
                        val asked = chosen.copy(textKey = answer.data.textKey)
                        it.copy(working = false, step = HoldStep.Words, words = answer.data, asked = asked, problem = said)
                    }
                is NetworkResult.Failure -> refused(answer.error)
            }
        }

        /** Their yes: who they are is proven for this alone, and a proof is good once. */
        fun allow() {
            val now = _ui.value
            val asked = now.asked ?: return
            if (now.working) return
            wasUsed = false
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                val outcome =
                    proof.ask({ nowStands(asked) }, now.sheet?.labels?.proof) { token, verifiedBy ->
                        holds.allow(dealId, asked.copy(verifiedBy = verifiedBy), token)
                    }
                when (outcome) {
                    HoldProof.Outcome.Went -> _ui.update { it.copy(working = false, done = true) }
                    HoldProof.Outcome.Closed -> _ui.update { it.copy(working = false) }
                    is HoldProof.Outcome.NotProven -> _ui.update { it.copy(working = false, problem = outcome.message) }
                    is HoldProof.Outcome.Refused ->
                        when {
                            outcome.error.dealCode == TEXT_CHANGED -> askWords(asked.copy(textKey = null), outcome.error.message)
                            // The page says what stands.
                            wasUsed ->
                                _ui.update {
                                    it.copy(working = false, step = it.sheet.first, words = null, asked = null, problem = null)
                                }
                            else -> refused(outcome.error)
                        }
                }
            }
        }

        /** The yes counted although its answer was lost, and it was used already: somebody is booked. */
        private var wasUsed = false

        /** What stands now is what they said yes to, and it didn't before. Null: it was used already, so there is nothing to ask for. */
        private suspend fun nowStands(yes: HoldYes): Boolean? {
            val before = _ui.value.sheet?.given
            val wanted = if (yes.hold == null) HoldPermissionDto.RESERVE else HoldPermissionDto.HOLD
            val fresh = (holds.sheet(dealId) as? NetworkResult.Success)?.data
            if (fresh?.isTask == true && fresh.given == null && fresh.blocked != null) {
                wasUsed = true
                _ui.update { it.with(fresh).copy(working = true) }
                return null
            }
            return fresh?.given?.state == wanted && fresh.given != before
        }

        /** The server's own words; what it was about is read once more, since something there changed. */
        private suspend fun refused(error: NetworkError) {
            if (error.isUnheard) return _ui.update { it.copy(working = false, problem = DealWords.UNHEARD) }
            val before = _ui.value.sheet?.revision
            val now = read()
            val words =
                when {
                    now == null -> null
                    // A 404 beside a page that is there: the card.
                    error == NetworkError.NotFound -> "This card isn’t there any more. Choose another one."
                    // It stands on the page already, with the way out.
                    error.message == now.blocked?.line -> null
                    else -> error.message
                }
            // It was about something that is chosen on the page before; who they are is still asked on this one.
            val isBefore = now?.revision == before && error.code != FORBIDDEN
            _ui.update {
                val step = if (isBefore && it.step == HoldStep.Words) HoldStep.Card else it.step
                it.copy(working = false, step = step, problem = words ?: it.problem)
            }
        }

        /** "Ask before reserving" where something is allowed already: it is taken back. */
        fun takeBack() {
            if (_ui.value.working) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer = holds.takeBack(dealId)
                    val stands = if (answer is NetworkResult.Success) false else read()?.given?.stands ?: true
                    val words = (answer as? NetworkResult.Failure)?.error?.let { if (it.isUnheard) DealWords.UNHEARD else it.message }
                    _ui.update { it.copy(working = false, done = !stands, problem = words.takeIf { stands }) }
                }
            }
        }

        companion object {
            const val DEAL_KEY = "dealId"
            private const val TEXT_CHANGED = "TEXT_CHANGED"
            private const val FORBIDDEN = 403
            const val GIG_KEY = "gig"

            private val HoldSheetDto.changed: String get() = (labels ?: HoldLabelsDto()).changed
        }
    }
