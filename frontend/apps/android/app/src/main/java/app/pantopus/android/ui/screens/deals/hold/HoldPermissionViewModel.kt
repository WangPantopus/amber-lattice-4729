@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.StepUpCoordinator
import app.pantopus.android.data.api.models.auth.AuthErrorBodyParser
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

/** One yes after the other: one match (07A), one hold on one card (07B), and the exact words before they prove who they are. */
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
    /** Allowed, or taken back: the search's own page says it. */
    val done: Boolean = false,
) {
    override fun toString(): String = "HoldPermissionUi($step)"
}

/**
 * The two yeses of a buyer (docs/product/deal-agent/13-spending-rules.md, section 5; 09-commitment-contract.md, sections 10.2 and
 * 10.3). Nothing is allowed before the server said so: an answer that got lost is looked up, never taken for a yes.
 */
@HiltViewModel
class HoldPermissionViewModel
    @Inject
    constructor(
        private val holds: HoldsRepository,
        private val stepUp: StepUpCoordinator,
        private val lock: AppLockManager,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val dealId: String = checkNotNull(saved[DEAL_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HoldPermissionUi())
        val ui: StateFlow<HoldPermissionUi> = _ui.asStateFlow()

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
                        step = HoldStep.Reserve,
                        draft = HoldDraft.of(read.hold),
                        words = null,
                        asked = null,
                        problem = CHANGED.takeIf { sheet != null },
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
            when (now.step) {
                HoldStep.Reserve -> return false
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
            _ui.update { it.copy(working = true, problem = null) }
            // A phone that can't say how it knew them doesn't count: then they sign in again.
            viewModelScope.launch { prove(asked, if (sensor() == null) BY_PASSWORD else null) }
        }

        private suspend fun prove(
            asked: HoldYes,
            ways: List<String>?,
        ) {
            when (val proof = stepUp.obtainToken(HoldsRepository.PURPOSE, ways)) {
                StepUpCoordinator.Outcome.Cancelled -> _ui.update { it.copy(working = false) }
                is StepUpCoordinator.Outcome.Failed -> _ui.update { it.copy(working = false, problem = proof.message) }
                is StepUpCoordinator.Outcome.Token -> {
                    val byPhone = proof.method == StepUpCoordinator.METHOD_DEVICE_KEY
                    val yes = asked.copy(verifiedBy = sensor().takeIf { byPhone })
                    val answer =
                        withContext(NonCancellable) {
                            holds.allow(dealId, yes, proof.stepUpToken).also { settle(yes, it, byPhone) }
                        }
                    // The phone's own check wasn't enough: once, they sign in again.
                    if (byPhone && answer.wantsPassword && !_ui.value.done) prove(asked, BY_PASSWORD)
                }
            }
        }

        private suspend fun settle(
            yes: HoldYes,
            answer: NetworkResult<HoldPermissionDto?>,
            byPhone: Boolean,
        ) {
            val error = (answer as? NetworkResult.Failure)?.error
            when {
                error == null -> _ui.update { it.copy(working = false, done = true) }
                // Only the answer may have been lost. A phone sends such a request again by itself, and a proof is good once: then
                // the second one is refused, although the first went through.
                (error.isUnheard || error.code == FORBIDDEN) && nowStands(yes) -> _ui.update { it.copy(working = false, done = true) }
                byPhone && answer.wantsPassword -> Unit
                error.isUnheard -> _ui.update { it.copy(working = false, problem = DealWords.UNHEARD) }
                error.dealCode == TEXT_CHANGED -> askWords(yes.copy(textKey = null, verifiedBy = null), error.message)
                else -> refused(error)
            }
        }

        /** What stands now is what they said yes to, and it didn't before. */
        private suspend fun nowStands(yes: HoldYes): Boolean {
            val before = _ui.value.sheet?.given
            val wanted = if (yes.hold == null) HoldPermissionDto.RESERVE else HoldPermissionDto.HOLD
            val given = (holds.sheet(dealId) as? NetworkResult.Success)?.data?.given
            return given?.state == wanted && given != before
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

        /** Which sensor a strong proof of this phone comes from. A phone with both doesn't tell an app which one it was. */
        private fun sensor(): String? = SENSORS[lock.biometricLabel.value]

        companion object {
            const val DEAL_KEY = "dealId"
            private const val TEXT_CHANGED = "TEXT_CHANGED"
            private const val FORBIDDEN = 403
            private const val CHANGED = "Your search has changed. Look at it again first."
            private val BY_PASSWORD = listOf(StepUpCoordinator.METHOD_PASSWORD)
            private val SENSORS = mapOf("Fingerprint" to "fingerprint", "Face Unlock" to "face")

            /** `403 STEP_UP_REQUIRED`, and signing in again is the way. */
            private val NetworkResult<*>.wantsPassword: Boolean
                get() {
                    val body = ((this as? NetworkResult.Failure)?.error as? NetworkError.Forbidden)?.body
                    return StepUpCoordinator.METHOD_PASSWORD in AuthErrorBodyParser.parseStepUp(body)?.methods.orEmpty()
                }
        }
    }
