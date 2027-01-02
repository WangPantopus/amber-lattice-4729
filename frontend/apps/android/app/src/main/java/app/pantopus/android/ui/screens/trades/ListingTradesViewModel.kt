@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.trades

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.trades.ListingTradesRepository
import app.pantopus.android.data.transaction_reviews.TransactionReviewsRepository
import app.pantopus.android.ui.screens.contentdetail.send
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewContext
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewDraft
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSheetTarget
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSubmitResult
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The trades about one item, and what is being sent about one of them. */
data class ListingTradesUi(
    val trades: List<TradeDto> = emptyList(),
    /** Read once, or given up on: until then nothing is said about trades. */
    val loaded: Boolean = false,
    /** The trade whose answer is on its way. */
    val busyId: String? = null,
    /** A line to say once: what was done, or the server's refusal as it stands. */
    val said: String? = null,
    /** [said] is a refusal, or that no answer came. */
    val refused: Boolean = false,
    /** Goes up after every answer, so the item's own page is read again. */
    val revision: Int = 0,
)

/** My things on sale, to choose from. */
sealed interface MyThingsState {
    data object Loading : MyThingsState

    data object Failed : MyThingsState

    data class Ready(
        val things: List<ListingDto>,
    ) : MyThingsState
}

/** What the offer form is doing. */
data class TradeSendState(
    val sending: Boolean = false,
    val error: String? = null,
)

private const val HTTP_FORBIDDEN = 403

@HiltViewModel
class ListingTradesViewModel
    @Inject
    constructor(
        private val trades: ListingTradesRepository,
        private val listings: ListingsRepository,
        private val reviews: TransactionReviewsRepository,
        private val auth: AuthRepository,
    ) : ViewModel() {
        private var listingId: String = ""

        /** Trades whose "We've swapped" was refused for good, by id, with why. */
        private val over = mutableMapOf<String, String>()
        private val _ui = MutableStateFlow(ListingTradesUi())
        val ui: StateFlow<ListingTradesUi> = _ui.asStateFlow()

        private val _myThings = MutableStateFlow<MyThingsState>(MyThingsState.Loading)
        val myThings: StateFlow<MyThingsState> = _myThings.asStateFlow()

        private val _sending = MutableStateFlow(TradeSendState())
        val sending: StateFlow<TradeSendState> = _sending.asStateFlow()

        /** Reads the trades about [id]; asking again reads them again. A guest has none to read. */
        fun load(id: String) {
            listingId = id
            viewModelScope.launch { read() }
        }

        private suspend fun read() {
            if (listingId.isEmpty() || auth.state.value !is AuthRepository.State.SignedIn) return
            val asked = listingId
            val answer = trades.list(asked)
            if (asked != listingId) return
            val found = (answer as? NetworkResult.Success)?.data?.trades
            _ui.update { it.copy(trades = (found ?: it.trades).map(::marked), loaded = true) }
        }

        fun accept(trade: TradeDto) = act(trade, "You accepted the trade.") { trades.accept(trade.id) }

        fun decline(trade: TradeDto) = act(trade, "You declined the trade.") { trades.decline(trade.id) }

        fun takeBack(trade: TradeDto) = act(trade, "You took your offer back.") { trades.cancel(trade.id) }

        fun callOff(trade: TradeDto) = act(trade, calledOffSaid(trade)) { trades.cancel(trade.id) }

        private fun calledOffSaid(trade: TradeDto): String {
            val mine = trade.iGive().map { it.theName }
            return "Called off. ${listed(mine).capitalFirst()} ${if (mine.size > 1) "are" else "is"} on sale again."
        }

        fun saySwapped(trade: TradeDto) = act(trade, finishing = true) { trades.swapped(trade.id) }

        fun sayNotYet(trade: TradeDto) = act(trade) { trades.notYet(trade.id) }

        fun takeBackSwapped(trade: TradeDto) = act(trade) { trades.takeBackSwapped(trade.id) }

        /** After any answer the trades are read again: a refusal means that something changed. */
        private fun act(
            trade: TradeDto,
            said: String? = null,
            finishing: Boolean = false,
            call: suspend () -> NetworkResult<*>,
        ) {
            if (_ui.value.busyId != null) return
            _ui.update { it.copy(busyId = trade.id, said = null) }
            viewModelScope.launch {
                val error = (call() as? NetworkResult.Failure)?.error
                val why = error?.takeIf { finishing }?.let(::whyOver)
                if (why != null) over[trade.id] = why
                read()
                // Told by the refusal's code, never by its words: the card then says why in the app's own.
                val line = if (why != null) "This trade can’t be finished." else error?.message ?: said
                _ui.update { it.copy(busyId = null, said = line, refused = error != null, revision = it.revision + 1) }
            }
        }

        fun saidShown() = _ui.update { it.copy(said = null) }

        private fun whyOver(error: NetworkError): String? =
            when {
                error.refusalCode() == "TRADE_OVER" -> NOT_KEPT_LINE
                // One of the two has blocked the other; it is never said who.
                error.code == HTTP_FORBIDDEN -> BLOCKED_LINE
                else -> null
            }

        /** Such a trade no longer offers "We've swapped": not on its card, and not in the bar. */
        private fun marked(trade: TradeDto): TradeDto {
            val why = over[trade.id] ?: return trade
            return trade.copy(can = trade.can - "say_swapped" - "say_not_yet", overLine = why)
        }

        /** My things on sale under my own name, without the item itself and without what is only wanted. */
        fun loadMyThings() {
            // An offer on its way stays so: after a look at "Money" and back it can't be sent a second time.
            if (!_sending.value.sending) _sending.value = TradeSendState()
            _myThings.value = MyThingsState.Loading
            viewModelScope.launch {
                _myThings.value = readMyThings()?.let(MyThingsState::Ready) ?: MyThingsState.Failed
            }
        }

        fun offer(
            offeredIds: List<String>,
            cash: Double?,
            message: String?,
            onSent: () -> Unit,
        ) {
            if (_sending.value.sending || offeredIds.isEmpty()) return
            _sending.value = TradeSendState(sending = true)
            viewModelScope.launch {
                when (val answer = trades.offer(listingId, offeredIds, message, cash)) {
                    is NetworkResult.Success -> {
                        read()
                        _sending.value = TradeSendState()
                        _ui.update { it.copy(revision = it.revision + 1) }
                        onSent()
                    }
                    is NetworkResult.Failure -> {
                        _sending.value = TradeSendState(error = answer.error.message)
                        // Something of mine may have gone off sale meanwhile: the list is read again, the refusal stays.
                        readMyThings()?.let { _myThings.value = MyThingsState.Ready(it) }
                    }
                }
            }
        }

        private suspend fun readMyThings(): List<ListingDto>? =
            (listings.myListings(status = "active") as? NetworkResult.Success)
                ?.data
                ?.listings
                ?.filter { it.id != listingId && it.isWanted != true && it.listingType != "wanted_request" }

        suspend fun review(
            target: TransactionReviewSheetTarget,
            draft: TransactionReviewDraft,
        ): TransactionReviewSubmitResult {
            val result = reviews.send(target, draft)
            if (result !is TransactionReviewSubmitResult.Failed) {
                read()
                _ui.update { it.copy(revision = it.revision + 1) }
            }
            return result
        }

        /** The review form for a finished trade, or null when the other person's account is gone. */
        fun reviewTarget(
            trade: TradeDto,
            listingTitle: String,
        ): TransactionReviewSheetTarget? {
            val other = trade.otherPerson ?: return null
            return TransactionReviewSheetTarget(
                id = trade.id,
                context = TransactionReviewContext.ListingTrade,
                reviewedId = other.id,
                reviewedName = trade.name,
                transactionTitle = listingTitle,
                listingId = trade.target.id,
                tradeId = trade.id,
            )
        }
    }
