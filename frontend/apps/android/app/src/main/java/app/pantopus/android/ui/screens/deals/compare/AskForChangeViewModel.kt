@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.CounterDraftResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.gigs.GigsRepository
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
import java.util.Locale
import javax.inject.Inject

data class AskForChangeUi(
    val draft: CounterDraftResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Why there is nothing to ask: the server's own words. */
    val refused: String? = null,
    /** What they also ask for, by its key. */
    val include: Set<String> = emptySet(),
    val amount: String = "",
    /** The amount is the person's own, not the drafted one. */
    val typed: Boolean = false,
    val message: String = "",
    val sending: Boolean = false,
    val problem: String? = null,
    val sent: Boolean = false,
) {
    val amountValue: Double? get() = amount.trim().toDoubleOrNull()?.takeIf { it > 0.0 }

    /** "Send $80 to Alex"; without an amount, the server's "Send to Alex". */
    val button: String
        get() {
            val said = draft?.button.orEmpty()
            val value = amountValue ?: return said
            val price = if (value % 1.0 == 0.0) "$${value.toLong()}" else String.format(Locale.US, "$%.2f", value)
            return said.replaceFirst("Send ", "Send $price ")
        }
}

/**
 * "Ask for a change" (14): a drafted counter-offer the poster reads, edits and sends themself, through the app's own counter.
 * The amount is only there when a labeled typical price gives one; the poster's private limit is never used to suggest it.
 */
@HiltViewModel
class AskForChangeViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val gigs: GigsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val gigId: String = checkNotNull(saved[CompareBidsViewModel.GIG_KEY])
        private val bidId: String = checkNotNull(saved[CompareBidsViewModel.BID_KEY])

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(AskForChangeUi())
        val ui: StateFlow<AskForChangeUi> = _ui.asStateFlow()

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false, refused = null) }
            viewModelScope.launch {
                when (val result = deals.counterDraft(gigId, bidId)) {
                    is NetworkResult.Success -> {
                        val draft = result.data
                        val drafted =
                            draft.amountCents?.let {
                                if (it % CENTS == 0) {
                                    "${it / CENTS}"
                                } else {
                                    String.format(
                                        Locale.US,
                                        "%.2f",
                                        it / 100.0,
                                    )
                                }
                            }
                        _ui.update {
                            it.copy(
                                draft = draft,
                                loading = false,
                                // What was changed here before the app was put away comes first.
                                include = saved.get<ArrayList<String>>(INCLUDE)?.toSet() ?: draft.include.map { one -> one.key }.toSet(),
                                amount = saved[AMOUNT] ?: drafted.orEmpty(),
                                typed = saved.contains(AMOUNT),
                                message = saved[MESSAGE] ?: draft.message.orEmpty(),
                            )
                        }
                    }
                    is NetworkResult.Failure -> {
                        val error = result.error
                        if (error.code == NOT_FOUND) switches.refresh()
                        // Asked already, or the bid moved: said as it is, with the way back.
                        val refused = error.message.takeIf { (error.code ?: 0) in REFUSALS }
                        _ui.update { it.copy(loading = false, failed = refused == null, refused = refused) }
                    }
                }
            }
        }

        fun toggle(key: String) {
            _ui.update { it.copy(include = if (key in it.include) it.include - key else it.include + key, problem = null) }
            saved[INCLUDE] = ArrayList(_ui.value.include)
        }

        fun setAmount(value: String) {
            val clean = value.filter { it.isDigit() || it == '.' }.take(MOST_DIGITS)
            _ui.update { it.copy(amount = clean, typed = true, problem = null) }
            saved[AMOUNT] = clean
        }

        fun setMessage(value: String) {
            _ui.update { it.copy(message = value.take(MOST_WORDS), problem = null) }
            saved[MESSAGE] = _ui.value.message
        }

        /** Sent once pressed, also when the page is left. */
        fun send() {
            val now = _ui.value
            val amount = now.amountValue ?: return
            if (now.sending) return
            _ui.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val order = now.draft?.include.orEmpty().map { it.key }.filter { it in now.include }
                    val result = gigs.counterBid(gigId, bidId, amount, now.message.trim().ifEmpty { null }, order)
                    _ui.update {
                        when (result) {
                            is NetworkResult.Success -> it.copy(sending = false, sent = true)
                            is NetworkResult.Failure ->
                                it.copy(sending = false, problem = if (result.error.isUnheard) DealWords.UNHEARD else result.error.message)
                        }
                    }
                }
            }
        }

        private companion object {
            const val INCLUDE = "ask.include"
            const val AMOUNT = "ask.amount"
            const val MESSAGE = "ask.message"
            const val CENTS = 100
            const val NOT_FOUND = 404
            const val MOST_DIGITS = 9
            const val MOST_WORDS = 500
            val REFUSALS = setOf(400, 403, 409)
        }
    }
