@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.ShippingStepRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.OrderDeliveryRepository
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
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What can be asked about an order that is shipped. */
enum class ShippingQuestion { Ship, Number, Back, Said, Lost }

/** The question that is open, and the step of the order it was asked at: the answer is for that one. */
data class AskedShipping(
    val orderId: String,
    val question: ShippingQuestion,
    val rev: Int,
)

data class OrderShippingUi(
    val asked: AskedShipping? = null,
    val working: Set<String> = emptySet(),
    /** Who carries it and its number, as chosen on the sheet. */
    val carrier: String? = null,
    val number: String = "",
    /** What the server didn't take of them, and which. */
    val problem: String? = null,
    val problemField: String? = null,
) {
    override fun toString(): String = "OrderShippingUi(asked=${asked?.question})"
}

/** What the ticket of an order that is shipped may ask for; its address and what isn't in it are as a delivery's. */
data class TicketShippingActions(
    val ask: (ShippingQuestion) -> Unit = {},
    /** One that is being cancelled is back at the shop. */
    val broughtBack: () -> Unit = {},
)

/**
 * Orders the shop sends by a carrier, on the counter's screen: that one was shipped, its number, what became of it. Each step names what
 * the ticket showed, so an old screen changes nothing. Only the customer, or Pantopus's staff, says that it arrived.
 */
@HiltViewModel
class BusinessOrderShippingViewModel
    @Inject
    constructor(
        private val deliveries: OrderDeliveryRepository,
        private val orders: StorefrontOrdersRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderShippingUi())
        val ui: StateFlow<OrderShippingUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BusinessOrderDto>(extraBufferCapacity = 8)

        /** An order as the server answered it: the queue takes it over. */
        val changed: SharedFlow<BusinessOrderDto> = _changed.asSharedFlow()

        private val _notices = MutableSharedFlow<OrdersNotice>(extraBufferCapacity = 4)
        val notices: SharedFlow<OrdersNotice> = _notices.asSharedFlow()

        init {
            viewModelScope.launch { orders.queueEnded().filter { it == businessId }.collect { _ui.value = OrderShippingUi() } }
        }

        fun ticketActions(order: BusinessOrderDto): TicketShippingActions =
            if (order.shipping == null) {
                TicketShippingActions()
            } else {
                TicketShippingActions(ask = { ask(order, it) }, broughtBack = { broughtBack(order) })
            }

        /** The queue as it is now: what moved without this person closes the question about it. */
        fun follow(open: List<BusinessOrderDto>) {
            val asked = _ui.value.asked ?: return
            val now = open.firstOrNull { it.id == asked.orderId }
            if (asked.orderId in _ui.value.working || now?.shipping?.rev == asked.rev) return
            _ui.update { it.copy(asked = null) }
            say(movedWords(now?.orderNumber ?: "This order"))
        }

        private fun ask(
            order: BusinessOrderDto,
            question: ShippingQuestion,
        ) {
            val shipping = order.shipping ?: return
            val rev = shipping.rev ?: return
            // Only a change of the number starts from what stands.
            val changes = question == ShippingQuestion.Number
            _ui.update {
                it.copy(
                    asked = AskedShipping(order.id, question, rev),
                    carrier = shipping.carrier.takeIf { changes },
                    number = shipping.trackingNumber?.takeIf { changes }.orEmpty(),
                    problem = null,
                    problemField = null,
                )
            }
        }

        fun close() = _ui.update { if (it.asked?.orderId in it.working) it else it.copy(asked = null) }

        fun choose(carrier: String) = _ui.update { it.copy(carrier = carrier, problem = null, problemField = null) }

        fun type(number: String) = _ui.update { it.copy(number = number.take(MOST_TYPED), problem = null, problemField = null) }

        /** "Mark as shipped", or the number put right. */
        fun send(order: BusinessOrderDto) {
            val ui = _ui.value
            val asked = ui.asked ?: return
            val carrier = ui.carrier ?: return
            val ships = asked.question == ShippingQuestion.Ship
            val step = if (ships) ShippingStepRequest.SHIP else ShippingStepRequest.NUMBER
            val number = ui.number.trim().ifEmpty { null }
            val done = if (ships) "${nameOf(order)} knows ${order.orderNumber} is on its way." else "Saved."
            step(order, ShippingStepRequest(step, asked.rev, carrier = carrier, number = number), done)
        }

        fun back(
            order: BusinessOrderDto,
            why: String,
        ) {
            val asked = _ui.value.asked ?: return
            val customer = nameOf(order)
            val done =
                if (why == NOT_SENT) {
                    "${order.orderNumber} is back to packed. $customer hears that it hasn’t left yet."
                } else {
                    "$customer knows ${order.orderNumber} came back."
                }
            step(order, ShippingStepRequest(ShippingStepRequest.BACK, asked.rev, why = why), done)
        }

        fun saidDelivered(order: BusinessOrderDto) {
            val asked = _ui.value.asked ?: return
            val done = "${nameOf(order)} is asked whether ${order.orderNumber} arrived."
            step(order, ShippingStepRequest(ShippingStepRequest.SAID, asked.rev), done)
        }

        fun lost(order: BusinessOrderDto) {
            val asked = _ui.value.asked ?: return
            val done = "${nameOf(order)} knows ${order.orderNumber} was lost."
            step(order, ShippingStepRequest(ShippingStepRequest.LOST, asked.rev), done)
        }

        /** Being cancelled already: its customer was told, and there is nothing to ask. */
        private fun broughtBack(order: BusinessOrderDto) {
            val rev = order.shipping?.rev ?: return
            step(order, ShippingStepRequest(ShippingStepRequest.BACK, rev, why = "other"), "${order.orderNumber} is back at the shop.")
        }

        private fun step(
            order: BusinessOrderDto,
            sent: ShippingStepRequest,
            done: String,
        ) {
            if (order.id in _ui.value.working) return
            _ui.update { it.copy(working = it.working + order.id, problem = null, problemField = null) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: it was taken, or it wasn't.
                when (val result = withContext(NonCancellable) { deliveries.ship(businessId, order.id, sent) }) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(working = it.working - order.id, asked = null) }
                        _changed.emit(result.data)
                        say(done)
                    }
                    is NetworkResult.Failure -> refused(order, sent, done, result.error)
                }
            }
        }

        private suspend fun refused(
            order: BusinessOrderDto,
            sent: ShippingStepRequest,
            done: String,
            error: NetworkError,
        ) {
            val problem = error.commerceProblem("That didn't go through. Try again.")
            // Something on the sheet isn't right: it is said there, and nothing else changed.
            if (error.code == NOT_RIGHT && _ui.value.asked != null) {
                return _ui.update { it.copy(working = it.working - order.id, problem = problem.message, problemField = problem.field) }
            }
            val now = (orders.businessOrder(businessId, order.id) as? NetworkResult.Success)?.data?.order
            _ui.update { it.copy(working = it.working - order.id, asked = null) }
            now?.let { _changed.emit(it) }
            // Only the answer was lost: the order stands one step on.
            val refusal = error.code in REFUSALS
            if (!refusal && now?.shipping?.rev == sent.seen + 1) return say(done)
            // A colleague was faster: that is no error of theirs, and the ticket shows how it stands.
            say(problem.message, bad = error.code != CONFLICT)
        }

        private fun say(
            words: String,
            bad: Boolean = false,
        ) {
            _notices.tryEmit(OrdersNotice(words, bad = bad))
        }

        companion object {
            /** "It hasn't left after all": shipping it was a slip. */
            const val NOT_SENT = "not_sent"
            private const val NOT_RIGHT = 400
            private const val CONFLICT = 409
            private val REFUSALS = 400..499

            /** A number with the spaces of its label; the server takes them out. */
            private const val MOST_TYPED = 60
        }
    }
