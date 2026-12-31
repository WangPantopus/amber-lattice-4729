@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.LeaveOutLine
import app.pantopus.android.data.api.models.orders.OrderHelpDto
import app.pantopus.android.data.api.models.orders.OrderHelpReasonDto
import app.pantopus.android.data.api.models.orders.OrderHelpRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.orders.OrderAnswer
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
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

/** What the sheet over the order shows. */
sealed interface OrderHelpStep {
    /** "Was something wrong?", with the choices. */
    data object Why : OrderHelpStep

    /** The exact words for one of them, and what can be done with them. */
    data class Words(val reason: String) : OrderHelpStep

    /** What was missing, item by item. */
    data class Items(val reason: String) : OrderHelpStep

    /** The shop was told, and nothing else was asked. */
    data class Told(val title: String) : OrderHelpStep
}

data class OrderHelpUi(
    val step: OrderHelpStep? = null,
    /** What was typed, by the reason it was typed for: kept while they look at another choice. */
    val typed: Map<String, String> = emptyMap(),
    /** How many of each item weren't there, by its line's id. */
    val missing: Map<String, Int> = emptyMap(),
    /** [OrderHelpDto.ASK_REFUND], [OrderHelpDto.TELL_SHOP] or [OrderHelpDto.TAKE_BACK]: being sent. */
    val busy: String? = null,
    val problem: String? = null,
) {
    val own: String get() = reason?.let { typed[it] }.orEmpty()

    val reason: String? get() = (step as? OrderHelpStep.Words)?.reason ?: (step as? OrderHelpStep.Items)?.reason
}

/**
 * "Something was wrong" with an order (`order_help`; docs/product/autopilot-v2/14-ordering-contract.md, section 7). Nothing
 * here moves money: it asks the shop, or only tells it. A lost answer isn't a no: the order as it is now says whether it
 * went through, and the same request sent again is one.
 */
@HiltViewModel
class OrderHelpViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(OrderHelpUi())
        val ui: StateFlow<OrderHelpUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BuyerOrderDto>(extraBufferCapacity = 2)

        /** The order as an answer left it. */
        val changed: SharedFlow<BuyerOrderDto> = _changed.asSharedFlow()

        private var changedAt = -REST_MS

        /** What stands under the finger has just changed: "Take it back" takes the place of what was pressed. */
        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < REST_MS

        private fun rest() {
            changedAt = SystemClock.uptimeMillis()
        }

        fun open() = _ui.update { it.copy(step = OrderHelpStep.Why, problem = null) }

        fun pick(reason: String) {
            // The words come up where the choice was: a quick second tap must not send them unread.
            rest()
            _ui.update { it.copy(step = OrderHelpStep.Words(reason), problem = null) }
        }

        fun pickItems(reason: String) {
            rest()
            _ui.update { it.copy(step = OrderHelpStep.Items(reason), problem = null) }
        }

        fun missing(
            lineId: String,
            count: Int,
        ) = _ui.update { it.copy(missing = it.missing + (lineId to count), problem = null) }

        /** What was missing, chosen from what was brought; their own words may stay out. */
        fun sendMissing(
            orderId: String,
            ask: Boolean,
        ) {
            val reason = (_ui.value.step as? OrderHelpStep.Items)?.reason ?: return
            val items = _ui.value.missing.filterValues { it > 0 }.map { LeaveOutLine(it.key, it.value) }.ifEmpty { return }
            post(orderId, OrderHelpRequest(reason, _ui.value.own.trim().ifEmpty { null }, ask, items))
        }

        /** Back from the words to the choices. */
        fun back() {
            if (_ui.value.busy == null) open()
        }

        fun close() {
            if (_ui.value.busy != null) return
            rest()
            _ui.update { it.copy(step = null, problem = null) }
        }

        fun type(words: String) =
            _ui.update { ui ->
                val reason = ui.reason ?: return@update ui
                ui.copy(typed = ui.typed + (reason to words.take(MOST_WORDS)), problem = null)
            }

        /** Sends the words that were on the screen; with [ask] it asks for the money back too. */
        fun send(
            orderId: String,
            reason: OrderHelpReasonDto,
            ask: Boolean,
        ) {
            // To a question only the answer goes along: the server puts the reason's own words before it.
            val typed = _ui.value.own.trim()
            val words = (if (reason.question != null && typed.isNotEmpty()) typed else reason.words ?: typed).ifEmpty { return }
            post(orderId, OrderHelpRequest(reason.key, words, ask))
        }

        private fun post(
            orderId: String,
            request: OrderHelpRequest,
        ) {
            val ask = request.ask
            run(
                orderId,
                if (ask) OrderHelpDto.ASK_REFUND else OrderHelpDto.TELL_SHOP,
                went = { help -> if (ask) !help.isChoosing else help.toldLine != null },
                done = { order ->
                    // Asked: the page itself says how it stands. Told: that is all there is to it.
                    val told = OrderHelpStep.Told(order.help?.toldLine ?: "${order.businessName} has your note")
                    _ui.update { it.copy(step = told.takeUnless { ask }, typed = if (ask) emptyMap() else it.typed, missing = emptyMap()) }
                },
            ) { orders.askHelp(orderId, request) }
        }

        fun takeBack(orderId: String) =
            run(orderId, OrderHelpDto.TAKE_BACK, went = { it.state != "asked" }, done = {}) { orders.takeBackHelp(orderId) }

        private fun run(
            orderId: String,
            name: String,
            went: (OrderHelpDto) -> Boolean,
            done: (BuyerOrderDto) -> Unit,
            send: suspend () -> OrderAnswer<BuyerOrderDto>,
        ) {
            if (_ui.value.busy != null || !online.value || justChanged()) return
            _ui.update { it.copy(busy = name, problem = null) }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile.
                val answer = withContext(NonCancellable) { send() }
                val error = answer.error
                val now = asItStands(orderId, answer)
                rest()
                // An order that couldn't be read whole comes without its help: that says nothing about what was sent.
                val help = now?.help
                // Another one is there already: this one, with other words or items, wasn't taken. The very same is answered as the first was.
                val another = error?.commerceProblem("")?.code == ALREADY_ASKED
                val worked = now != null && (error == null || !another && help != null && went(help))
                if (now != null && (worked || help != null)) _changed.tryEmit(now)
                val problem = if (worked) null else error?.takeIf { it.isRefusal }?.message ?: if (help != null) NOT_SENT else UNSURE
                _ui.update { it.copy(busy = null, problem = problem) }
                if (worked && now != null) done(now) else goOnInWords(orderId)
            }
        }

        /** The day is over in which it could be chosen: what they chose goes on in words, for them to send. */
        private suspend fun goOnInWords(orderId: String) {
            val key = (_ui.value.step as? OrderHelpStep.Items)?.reason ?: return
            val order = (orders.order(orderId) as? NetworkResult.Success)?.data ?: return
            val reason = order.help?.takeIf { it.isChoosing }?.reasons?.firstOrNull { it.key == key } ?: return
            if (reason.choosesItems) return
            _changed.tryEmit(order)
            _ui.update { ui ->
                val chosen =
                    order.items.orEmpty().mapNotNull { item ->
                        ui.missing[item.id]?.takeIf { it > 0 }?.let { "$it × ${item.name}" }
                    }
                val words = listOf("${chosen.joinToString(", ")}.", ui.typed[key].orEmpty().trim()).filter { it.isNotEmpty() }
                ui.copy(step = OrderHelpStep.Words(key), typed = ui.typed + (key to words.joinToString(" ").take(MOST_WORDS)))
            }
        }

        /** The order after an answer; a clear no says nothing new about it. */
        private suspend fun asItStands(
            orderId: String,
            answer: OrderAnswer<BuyerOrderDto>,
        ): BuyerOrderDto? {
            val error = answer.error
            if (answer.order != null) return answer.order
            if (error != null && error.isRefusal && error.code != CONFLICT) return null
            return (orders.order(orderId) as? NetworkResult.Success)?.data
        }

        /** The server said no in words; anything else may have gone through all the same. */
        private val NetworkError.isRefusal: Boolean get() = (code ?: 0) in REFUSALS && code != TIMED_OUT

        companion object {
            const val MOST_WORDS = 200
            private const val REST_MS = 500L
            private const val CONFLICT = 409
            private const val TIMED_OUT = 408
            private const val ALREADY_ASKED = "ALREADY_ASKED"
            private val REFUSALS = 400..499
            private const val NOT_SENT = "That didn't send. Try again."
            private const val UNSURE = "We couldn't tell if that went through. Sending it again is safe."
        }
    }
