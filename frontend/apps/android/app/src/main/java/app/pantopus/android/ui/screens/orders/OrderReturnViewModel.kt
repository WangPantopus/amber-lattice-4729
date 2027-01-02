@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.BuyerReturnDto
import app.pantopus.android.data.api.models.orders.ReturnPhotoDto
import app.pantopus.android.data.api.models.orders.ReturnPickRequest
import app.pantopus.android.data.api.models.orders.ReturnSentRequest
import app.pantopus.android.data.api.models.orders.ReturnStartRequest
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.orders.OrderAnswer
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.mayHaveGone
import app.pantopus.android.data.orders.returnProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What is open over the order about its return. */
enum class ReturnSheet { Back, Tracking, Keep }

data class OrderReturnUi(
    val sheet: ReturnSheet? = null,
    /** How many of each item go back, by its line's id; one that isn't ticked isn't here. */
    val counts: Map<String, Int> = emptyMap(),
    val reason: String? = null,
    val words: String = "",
    val way: String? = null,
    val carrier: String? = null,
    val number: String = "",
    val busy: Boolean = false,
    val problem: String? = null,
) {
    override fun toString(): String = "OrderReturnUi(sheet=$sheet)"
}

/** "Send something back": what the customer asks, says they sent, or keeps after all. A lost answer isn't a no. */
@HiltViewModel
class OrderReturnViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(OrderReturnUi())
        val ui: StateFlow<OrderReturnUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BuyerOrderDto>(extraBufferCapacity = 2)

        /** The order as an answer left it. */
        val changed: SharedFlow<BuyerOrderDto> = _changed.asSharedFlow()

        /** The sheet to choose on; where there is one thing it is ticked, and one way is picked. */
        fun openBack(returns: BuyerReturnDto) {
            val choose = returns.choose ?: return
            val only = choose.items.orEmpty().singleOrNull()?.id
            _ui.update {
                it.copy(
                    sheet = ReturnSheet.Back,
                    counts = it.counts.ifEmpty { if (only == null) emptyMap() else mapOf(only to 1) },
                    way = it.way ?: choose.ways.orEmpty().singleOrNull()?.key,
                    problem = null,
                )
            }
        }

        fun openTracking(returns: BuyerReturnDto) =
            _ui.update {
                val sent = returns.sent
                it.copy(sheet = ReturnSheet.Tracking, carrier = sent?.carrier, number = sent?.number.orEmpty(), problem = null)
            }

        fun askKeep() = _ui.update { it.copy(sheet = ReturnSheet.Keep, problem = null) }

        fun close() = _ui.update { if (it.busy) it else it.copy(sheet = null, problem = null) }

        /** What the sheet was about is over: why stays on the page. */
        fun gone() = _ui.update { if (it.busy) it else it.copy(sheet = null) }

        /** [count] of a line go back; none unticks it. */
        fun count(
            itemId: String,
            count: Int,
        ) = _ui.update {
            it.copy(counts = if (count > 0) it.counts + (itemId to count) else it.counts - itemId, problem = null)
        }

        fun reason(key: String) = _ui.update { it.copy(reason = key, problem = null) }

        fun words(typed: String) = _ui.update { it.copy(words = typed.take(MOST_WORDS), problem = null) }

        fun way(key: String) = _ui.update { it.copy(way = key, problem = null) }

        fun carrier(key: String) = _ui.update { it.copy(carrier = key, problem = null) }

        fun number(typed: String) = _ui.update { it.copy(number = typed.take(MOST_NUMBER), problem = null) }

        fun ask(
            orderId: String,
            /** What the sheet shows as chosen: only what can still go back. */
            picked: Map<String, Int>,
        ) {
            val now = _ui.value
            val reason = now.reason ?: return
            val way = now.way ?: return
            val items = picked.map { ReturnPickRequest(it.key, it.value) }.ifEmpty { return }
            val request = ReturnStartRequest(items, reason, now.words.trim().ifEmpty { null }, way)
            run(orderId, went = { it.state == ReturnState.ASKED }) { orders.startReturn(orderId, request) }
        }

        /** "I sent it", with the carrier and number both, or neither. */
        fun sent(orderId: String) {
            val now = _ui.value
            val number = now.number.trim().ifEmpty { null }
            val carrier = now.carrier.takeIf { number != null }
            run(
                orderId,
                went = { returns ->
                    returns.state == ReturnState.SENT && (number == null || plain(returns.sent?.number) == plain(number))
                },
            ) { orders.returnSent(orderId, ReturnSentRequest(carrier, number)) }
        }

        fun keep(orderId: String) =
            run(orderId, went = {
                it.state !in setOf(ReturnState.ASKED, ReturnState.ACCEPTED, ReturnState.SENT)
            }) { orders.keepReturn(orderId) }

        suspend fun photo(orderId: String): NetworkResult<ReturnPhotoDto> = orders.returnPhoto(orderId)

        private suspend fun readAgain(orderId: String) = (orders.order(orderId) as? NetworkResult.Success)?.data

        private fun plain(number: String?) = number.orEmpty().filter(Char::isLetterOrDigit).uppercase()

        private fun run(
            orderId: String,
            went: (BuyerReturnDto) -> Boolean,
            send: suspend () -> OrderAnswer<BuyerOrderDto>,
        ) {
            if (_ui.value.busy || !online.value) return
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile.
                val answer = withContext(NonCancellable) { send() }
                val error = answer.error
                val unheard = error?.mayHaveGone(answer.order != null) == true
                val order = answer.order ?: if (unheard) readAgain(orderId) else null
                val returns = order?.returns
                val worked = error == null || (unheard && returns != null && went(returns))
                // An order that couldn't be read whole comes without its return: that says nothing about what was sent.
                if (order != null && (returns != null || error == null)) _changed.tryEmit(order)
                val problem = error.returnProblem(worked, answer.order != null, returns != null, NOT_SENT, UNSURE)
                // What was chosen for one that went through isn't chosen for the next.
                _ui.update { if (worked) OrderReturnUi() else it.copy(busy = false, problem = problem) }
            }
        }

        companion object {
            const val MOST_WORDS = 200
            private const val MOST_NUMBER = 60
            private const val NOT_SENT = "That didn't send. Try again."
            private const val UNSURE = "We couldn't tell if that went through. Sending it again is safe."
        }
    }
