@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HoldHoursSheetDto
import app.pantopus.android.data.api.models.deals.HoldHoursYes
import app.pantopus.android.data.api.models.deals.HoldRangeDto
import app.pantopus.android.data.api.models.deals.HoldWordsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class HoldHoursUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The switch is off. */
    val gone: Boolean = false,
    val sheet: HoldHoursSheetDto? = null,
    val week: HoldRangeDto = HoldRangeDto(),
    val weekend: HoldRangeDto = HoldRangeDto(),
    /** The words of the permission with these hours, and what they were asked for; null while the hours are chosen. */
    val words: HoldWordsDto? = null,
    val asked: HoldHoursYes? = null,
    val working: Boolean = false,
    val problem: String? = null,
    /** It closes: the hours are changed, or there is nothing to change any more. The page it was opened from says which. */
    val end: HoursEnd? = null,
) {
    /** The hours are being chosen, not read or refused. */
    val toChoose: HoldHoursSheetDto? get() = sheet?.takeIf { it.blocked == null && words == null && !gone }

    override fun toString(): String = "HoldHoursUi(${words != null})"
}

/**
 * Other hours for a permission that stands (docs/product/deal-agent/20-hold-hours-contract.md, section 3): chosen on the sheet
 * they were chosen on before, then the words, the proof and the yes, as when they allowed it.
 */
@HiltViewModel
class HoldHoursViewModel
    @Inject
    constructor(
        private val holds: HoldsRepository,
        private val proof: HoldProof,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String = checkNotNull(saved[HoldPermissionViewModel.DEAL_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HoldHoursUi())
        val ui: StateFlow<HoldHoursUi> = _ui.asStateFlow()

        /** A yes that may have gone through without an answer. */
        private var unheard: HoldHoursYes? = null

        fun load() {
            if (_ui.value.working) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch { if (read().hasTheUnheard) went() }
        }

        /** They have what they said yes to, although no answer to it came: a card may be held in the new hours already. */
        private val HoldHoursSheetDto?.hasTheUnheard: Boolean get() = this != null && unheard?.isIn(hours) == true

        /** [why]: said when the permission is over, in place of the server's words for that. */
        private suspend fun read(why: String? = null): HoldHoursSheetDto? {
            val answer = holds.hours(dealId)
            _ui.update { now ->
                when (answer) {
                    is NetworkResult.Success -> now.with(answer.data)
                    is NetworkResult.Failure -> now.without(answer.error, why)
                }
            }
            return (answer as? NetworkResult.Success)?.data
        }

        private fun HoldHoursUi.without(
            error: NetworkError,
            why: String? = null,
        ): HoldHoursUi =
            when {
                error.dealCode == NO_PERMISSION -> copy(loading = false, end = HoursEnd(why ?: error.message, isChanged = false))
                error.code == NOT_FOUND -> copy(loading = false, gone = true, words = null, asked = null)
                else -> copy(loading = false, failed = sheet == null)
            }

        private fun HoldHoursUi.with(read: HoldHoursSheetDto): HoldHoursUi {
            val before = sheet
            val same = before != null && before.revision == read.revision && before.hours.isAt(read.hours.week, read.hours.weekend)
            val kept = copy(loading = false, failed = false, gone = false, sheet = read)
            return if (same) {
                if (read.blocked == null) kept else kept.copy(words = null, asked = null)
            } else {
                // It opens with the hours that they have, also when another phone of theirs has changed them meanwhile.
                val said = CHANGED.takeIf { before != null }
                kept.copy(week = read.hours.week, weekend = read.hours.weekend, words = null, asked = null, problem = said)
            }
        }

        fun change(
            week: HoldRangeDto,
            weekend: HoldRangeDto,
        ) = _ui.update { if (it.working) it else it.copy(week = week, weekend = weekend, problem = null) }

        /** From the words to the hours; false when the page is left. */
        fun back(): Boolean {
            val now = _ui.value
            if (now.working) return true
            if (now.words != null && now.problem == DealWords.UNHEARD) {
                // Whether they went through isn't known: the hours they have are read, not the ones they wished for.
                unheard = null
                _ui.value = HoldHoursUi()
                load()
            } else {
                _ui.update { it.copy(words = null, asked = null, problem = null) }
            }
            return now.words != null
        }

        /** The whole words with these hours. Nothing is changed by reading them. */
        fun readWords() {
            val now = _ui.value
            val sheet = now.sheet ?: return
            if (now.working) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch { askWords(HoldHoursYes(sheet.revision, sheet.textVersion, now.week, now.weekend)) }
        }

        private suspend fun askWords(
            chosen: HoldHoursYes,
            /** Said over the words, when they are read once more. */
            said: String? = null,
        ) {
            when (val answer = holds.hoursWords(dealId, chosen)) {
                is NetworkResult.Success ->
                    _ui.update {
                        val asked = chosen.copy(textKey = answer.data.textKey)
                        it.copy(working = false, words = answer.data, asked = asked, problem = said)
                    }
                is NetworkResult.Failure -> refused(chosen, answer.error)
            }
        }

        fun allow() {
            val now = _ui.value
            val asked = now.asked ?: return
            if (now.working) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                val outcome =
                    proof.ask({ nowStand(asked) }, now.sheet?.labels?.proof) { token, verifiedBy ->
                        holds.changeHours(dealId, asked.copy(verifiedBy = verifiedBy), token)
                    }
                when (outcome) {
                    HoldProof.Outcome.Went -> went()
                    HoldProof.Outcome.Closed -> _ui.update { it.copy(working = false) }
                    is HoldProof.Outcome.NotProven -> _ui.update { it.copy(working = false, problem = outcome.message) }
                    is HoldProof.Outcome.Refused -> refused(asked, outcome.error)
                }
            }
        }

        private fun went() = _ui.update { it.copy(working = false, end = HoursEnd(ARE_CHANGED, isChanged = true)) }

        /**
         * Whether the newest permission has the hours they said yes to, also when a card was held under it at once; null when it
         * is over.
         */
        private suspend fun nowStand(yes: HoldHoursYes): Boolean? =
            when (val answer = holds.hours(dealId)) {
                is NetworkResult.Success -> yes.isIn(answer.data.hours)
                is NetworkResult.Failure -> if (answer.error.code == NOT_FOUND) null else false
            }

        /** The server's own words. What it was about is read once more, since something there changed. */
        private suspend fun refused(
            yes: HoldHoursYes,
            error: NetworkError,
        ) {
            // They are theirs already, by the yes itself or by the one before it whose answer got lost.
            if (error.dealCode == HOURS_SAME && (yes.textKey != null || unheard?.isAsIn(yes) == true)) return went()
            val isLost = error.isUnheard || (error is NetworkError.Server && yes.textKey != null)
            if (isLost && yes.textKey != null) unheard = yes
            // It may be over meanwhile; then that is said.
            val now = read(error.message.takeIf { error.dealCode in OVER_BY })
            if (now.hasTheUnheard) return went()
            if (isLost) return _ui.update { it.copy(working = false, problem = DealWords.UNHEARD) }
            if (error.dealCode == TEXT_CHANGED && now != null && yes.isAnother(now)) {
                // Other words than they read, or than this page knew: these are read first.
                val again = yes.copy(textVersion = now.textVersion, textKey = null, verifiedBy = null)
                return askWords(again, error.message.takeIf { yes.textKey != null })
            }
            _ui.update {
                // Who they are is still asked for on the page with the words; everything else is about the hours.
                val stays = error.code == FORBIDDEN
                it.copy(
                    working = false,
                    words = it.words.takeIf { stays },
                    asked = it.asked.takeIf { stays },
                    // In place of the button the page says it already.
                    problem = error.message.takeIf { said -> said != now?.blocked?.line },
                )
            }
        }

        /** The words can be asked for once more: they were read, or this page knew older ones, and it is still the same search. */
        private fun HoldHoursYes.isAnother(now: HoldHoursSheetDto): Boolean =
            now.blocked == null && now.revision == revision && (textKey != null || now.textVersion != textVersion)

        private fun HoldHoursYes.isAsIn(other: HoldHoursYes): Boolean = week.sameAs(other.week) && weekend.sameAs(other.weekend)

        companion object {
            private const val NO_PERMISSION = "PERMISSION_NOT_FOUND"
            private const val TEXT_CHANGED = "TEXT_CHANGED"
            private const val HOURS_SAME = "HOURS_SAME"

            /** What ended it in the very moment of their yes. */
            private val OVER_BY = setOf("SEARCH_CHANGED", "PAUSED")
            private const val FORBIDDEN = 403
            private const val NOT_FOUND = 404
            private const val ARE_CHANGED = "Your hours are changed."
            private const val CHANGED = "Your hours have changed. Look at them again first."
        }
    }
