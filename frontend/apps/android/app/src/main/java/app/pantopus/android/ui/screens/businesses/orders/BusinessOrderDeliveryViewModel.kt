@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryPersonDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutLine
import app.pantopus.android.data.api.models.orders.LeaveOutRefundDto
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.OrderDeliveryRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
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
import java.util.UUID
import javax.inject.Inject

/** An address somebody opened, for the very step of the order it was read at: the customer may change it at the next. */
data class ShownAddress(
    val rev: Int,
    val address: OrderAddressDto? = null,
    /** Why it can't be shown. */
    val failed: String? = null,
) {
    val loading: Boolean get() = address == null && failed == null

    override fun toString(): String = "ShownAddress(rev=$rev, shown=${address != null})"
}

/** What can be asked about an order that is brought. */
enum class DeliveryQuestion { Done, Back, Collected, People, Missing }

/** The question that is open, and the step of the order it was asked at: the answer is for that one. */
data class AskedDelivery(
    val orderId: String,
    val question: DeliveryQuestion,
    val rev: Int,
    /** How often something had been left out of it. */
    val leftOut: Int,
)

/** Something that isn't in it: what was chosen, and what it comes to by the server. */
data class LeavingOut(
    /** How many of each line, by its id. */
    val gone: Map<String, Int> = emptyMap(),
    val amount: LeaveOutRefundDto? = null,
    val problem: String? = null,
    /** Sent, and no answer came: exactly this is sent again. */
    val unsure: SentLeaveOut? = null,
) {
    val lines: List<LeaveOutLine> get() = gone.filterValues { it > 0 }.map { LeaveOutLine(it.key, it.value) }
}

/** With the amount that was shown with it. */
data class SentLeaveOut(
    val request: LeaveOutRequest,
    val amountText: String?,
)

data class OrderDeliveryUi(
    val addresses: Map<String, ShownAddress> = emptyMap(),
    val working: Set<String> = emptySet(),
    val asked: AskedDelivery? = null,
    /** Who on the team can bring an order; null until it was read. */
    val people: List<DeliveryPersonDto>? = null,
    val peopleFailed: String? = null,
    val leaving: LeavingOut = LeavingOut(),
) {
    /** The address of [order], while the order is where it was when that was read. */
    fun address(order: BusinessOrderDto): ShownAddress? = addresses[order.id]?.takeIf { it.rev == order.delivery?.rev }
}

/** What the ticket of an order that is brought may ask for, and the address while it is open. */
data class TicketDeliveryActions(
    val address: ShownAddress? = null,
    val showAddress: () -> Unit = {},
    val hideAddress: () -> Unit = {},
    val ask: (DeliveryQuestion) -> Unit = {},
    /** It leaves with this person. */
    val leave: () -> Unit = {},
    /** One that is being cancelled is back at the shop. */
    val broughtBack: () -> Unit = {},
)

/**
 * Orders the shop brings itself, on the counter's screen: their steps, where they go, and what isn't in them. Each step names what the ticket
 * showed, so an old screen changes nothing. Where a customer lives is in memory alone, and goes with the step, the screen or the right to it.
 */
@HiltViewModel
class BusinessOrderDeliveryViewModel
    @Inject
    constructor(
        private val deliveries: OrderDeliveryRepository,
        private val orders: StorefrontOrdersRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderDeliveryUi())
        val ui: StateFlow<OrderDeliveryUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BusinessOrderDto>(extraBufferCapacity = 8)

        /** An order as the server answered it: the queue takes it over. */
        val changed: SharedFlow<BusinessOrderDto> = _changed.asSharedFlow()

        private val _notices = MutableSharedFlow<OrdersNotice>(extraBufferCapacity = 4)
        val notices: SharedFlow<OrdersNotice> = _notices.asSharedFlow()

        /** Sent without an answer, by order: for as long as this screen is there. What it leaves behind, the server finishes. */
        private val unsettled = mutableMapOf<String, SentLeaveOut>()
        private var priceJob: Job? = null

        init {
            // Their place on the team ended, or no longer has the orders: it all goes at the word itself.
            viewModelScope.launch { orders.queueEnded().filter { it == businessId }.collect { forget() } }
        }

        private fun forget() {
            priceJob?.cancel()
            unsettled.clear()
            _ui.value = OrderDeliveryUi()
        }

        /** The queue as it is now: what moved without this person closes its address and the question about it. */
        fun follow(open: List<BusinessOrderDto>) {
            val byId = open.associateBy { it.id }
            val before = _ui.value.asked
            _ui.update { ui ->
                val kept = ui.addresses.filter { (id, shown) -> id in ui.working || byId[id]?.delivery?.rev == shown.rev }
                ui.copy(addresses = kept, asked = ui.asked.takeUnless { hasMoved(it, byId, ui) })
            }
            if (before != null && _ui.value.asked == null) {
                say(
                    movedWords(byId[before.orderId]?.orderNumber ?: "This order"),
                )
            }
        }

        private fun hasMoved(
            asked: AskedDelivery?,
            open: Map<String, BusinessOrderDto>,
            ui: OrderDeliveryUi,
        ): Boolean {
            if (asked == null || asked.orderId in ui.working) return false
            val delivery = open[asked.orderId]?.delivery ?: return true
            // What isn't in it is as true on its way as at the shop, and a lost answer looks after itself.
            return if (asked.question == DeliveryQuestion.Missing) {
                ui.leaving.unsure == null && delivery.leftOut.orEmpty().size != asked.leftOut
            } else {
                delivery.rev != asked.rev
            }
        }

        private fun say(
            words: String,
            bad: Boolean = false,
        ) {
            _notices.tryEmit(OrdersNotice(words, bad = bad))
        }

        // ---- where it goes ----

        /** On a tap, each time anew: the server writes down who looked. */
        fun showAddress(order: BusinessOrderDto) {
            val rev = order.delivery?.rev ?: return
            if (_ui.value.address(order)?.loading == true) return
            put(order.id, ShownAddress(rev))
            viewModelScope.launch {
                val shown =
                    when (val result = deliveries.showAddress(businessId, order.id)) {
                        is NetworkResult.Success ->
                            result.data.address?.let { ShownAddress(rev, it) }
                                ?: ShownAddress(rev, failed = "The address isn't shown for this order any more.")
                        is NetworkResult.Failure ->
                            ShownAddress(rev, failed = result.error.commerceProblem("Couldn't show the address. Try again.").message)
                    }
                // Hidden, or taken away, while it was on its way.
                _ui.update { if (it.addresses[order.id]?.loading == true) it.copy(addresses = it.addresses + (order.id to shown)) else it }
            }
        }

        fun hideAddress(orderId: String) = _ui.update { it.copy(addresses = it.addresses - orderId) }

        private fun put(
            orderId: String,
            shown: ShownAddress,
        ) = _ui.update { it.copy(addresses = it.addresses + (orderId to shown)) }

        // ---- the steps ----

        fun ask(
            order: BusinessOrderDto,
            question: DeliveryQuestion,
        ) {
            val delivery = order.delivery ?: return
            val before = unsettled[order.id]
            val leaving =
                if (before == null) {
                    LeavingOut()
                } else {
                    LeavingOut(gone = before.request.items.associate { it.id to it.quantity }, problem = LOST, unsure = before)
                }
            _ui.update {
                it.copy(asked = AskedDelivery(order.id, question, delivery.rev, delivery.leftOut.orEmpty().size), leaving = leaving)
            }
            if (question == DeliveryQuestion.People) readPeople()
        }

        fun close() {
            priceJob?.cancel()
            _ui.update { if (it.asked?.orderId in it.working) it else it.copy(asked = null) }
        }

        fun readPeople() {
            _ui.update { it.copy(people = null, peopleFailed = null) }
            viewModelScope.launch {
                when (val result = deliveries.people(businessId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(people = result.data) }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(peopleFailed = result.error.commerceProblem("Couldn't load your team.").message) }
                }
            }
        }

        /** [seen]: the order's step on the screen this was tapped on. [person]: the name of [by]. */
        @Suppress("LongParameterList") // what a step can carry
        fun step(
            order: BusinessOrderDto,
            step: String,
            seen: Int,
            why: String? = null,
            how: String? = null,
            by: DeliveryPersonDto? = null,
        ) {
            if (order.id in _ui.value.working) return
            _ui.update { it.copy(working = it.working + order.id) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: it left, or it didn't.
                val result =
                    withContext(NonCancellable) { deliveries.move(businessId, order.id, DeliveryStepRequest(step, seen, by?.id, why, how)) }
                when (result) {
                    is NetworkResult.Success -> {
                        // Handed to somebody else, or over: this person needs the address no longer.
                        val rev = result.data.delivery?.rev?.takeIf { by == null && step != DeliveryStepRequest.DONE }
                        _ui.update {
                            val shown = it.addresses[order.id]?.takeIf { one -> rev != null && one.rev == seen }
                            val others = it.addresses - order.id
                            it.copy(
                                addresses = if (shown == null || rev == null) others else others + (order.id to shown.copy(rev = rev)),
                                working = it.working - order.id,
                                asked = null,
                            )
                        }
                        _changed.emit(result.data)
                        say(saidOf(order, step, why, how, by?.firstName))
                    }
                    is NetworkResult.Failure -> refused(order.id, result.error)
                }
            }
        }

        /** A colleague was faster, or it was cancelled: that is no error of theirs, and the ticket shows how it stands. */
        private suspend fun refused(
            orderId: String,
            error: NetworkError,
        ) {
            val now = readAgain(orderId)
            _ui.update { it.copy(working = it.working - orderId, asked = null) }
            now?.let { _changed.emit(it) }
            say(error.commerceProblem(FAILED).message, bad = error.code != CONFLICT)
        }

        private suspend fun readAgain(orderId: String): BusinessOrderDto? =
            (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.data?.order

        // ---- something isn't in it ----

        fun leave(
            order: BusinessOrderDto,
            lineId: String,
            count: Int,
        ) {
            _ui.update { it.copy(leaving = it.leaving.copy(gone = it.leaving.gone + (lineId to count), amount = null, problem = null)) }
            price(order)
        }

        /** What it comes to, by the server, before anything goes back. A question with an id of its own: it never stands in for the request. */
        fun price(order: BusinessOrderDto) {
            priceJob?.cancel()
            val lines = _ui.value.leaving.lines
            val seen = _ui.value.asked?.leftOut ?: return
            if (lines.isEmpty()) return
            _ui.update { it.copy(leaving = it.leaving.copy(problem = null)) }
            priceJob =
                viewModelScope.launch {
                    delay(PRICE_AFTER_MS)
                    val answer = deliveries.leaveOutAmount(businessId, order.id, LeaveOutRequest(lines, newId(), seen))
                    val amount = (answer as? NetworkResult.Success)?.data
                    val why = (answer as? NetworkResult.Failure)?.error?.commerceProblem("Couldn't work out the amount. Try again.")
                    _ui.update { it.copy(leaving = it.leaving.copy(amount = amount, problem = why?.message)) }
                }
        }

        fun sendLeftOut(order: BusinessOrderDto) {
            val ui = _ui.value
            val asked = ui.asked ?: return
            val amount = ui.leaving.amount
            if (order.id in ui.working) return
            if (ui.leaving.unsure == null && amount == null) return price(order)
            priceJob?.cancel()
            val sent =
                ui.leaving.unsure
                    ?: SentLeaveOut(
                        LeaveOutRequest(ui.leaving.lines, newId(), asked.leftOut),
                        amount?.takeIf { it.amountCents > 0 }?.amountText,
                    )
            unsettled[order.id] = sent
            _ui.update { it.copy(working = it.working + order.id, leaving = it.leaving.copy(problem = null)) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: what the server says of it is still heard.
                withContext(NonCancellable) {
                    when (val result = deliveries.leaveOut(businessId, order.id, sent.request)) {
                        is NetworkResult.Success -> {
                            unsettled -= order.id
                            _ui.update { it.copy(working = it.working - order.id, asked = null) }
                            _changed.emit(result.data.order)
                            leftOutWords(result.data.refund, nameOf(order)).let { (words, bad) -> say(words, bad) }
                        }
                        is NetworkResult.Failure -> notLeftOut(order, sent, result.error)
                    }
                }
            }
        }

        private suspend fun notLeftOut(
            order: BusinessOrderDto,
            sent: SentLeaveOut,
            error: NetworkError,
        ) {
            val problem = error.commerceProblem(FAILED)
            val refused = (error.code ?: 0).let { it in REFUSALS && it != TIMED_OUT }
            // Another choice is another request. No answer: only this very one is sent again.
            if (refused) unsettled -= order.id
            val now = readAgain(order.id)
            val moved = refused && problem.code == MOVED_ON
            _ui.update {
                val leaving =
                    if (refused) {
                        it.leaving.copy(amount = null, problem = problem.message, unsure = null)
                    } else {
                        it.leaving.copy(problem = LOST, unsure = sent)
                    }
                it.copy(working = it.working - order.id, asked = it.asked.takeUnless { moved }, leaving = leaving)
            }
            now?.let { _changed.emit(it) }
            if (moved) say(movedWords(order.orderNumber))
        }

        private fun newId() = UUID.randomUUID().toString()

        private companion object {
            const val FAILED = "That didn't go through. Try again."
            const val LOST = "We couldn't tell if that went through. Send it again: it only counts once."
            const val MOVED_ON = "DELIVERY_MOVED_ON"
            const val CONFLICT = 409
            const val TIMED_OUT = 408
            const val PRICE_AFTER_MS = 250L
            val REFUSALS = 400..499
        }
    }

/** An order moved while something about it was open. */
internal fun movedWords(orderNumber: String): String = "$orderNumber just changed. Look at it again."

internal fun nameOf(order: BusinessOrderDto): String = order.customer?.firstName?.takeIf { it.isNotBlank() } ?: "Your customer"

private fun saidOf(
    order: BusinessOrderDto,
    step: String,
    why: String?,
    how: String?,
    person: String?,
): String {
    val number = order.orderNumber
    val customer = nameOf(order)
    return when (step) {
        DeliveryStepRequest.LEAVE ->
            if (person == null) "$customer knows $number is on its way." else "$person brings $number. $customer knows it is on its way."
        DeliveryStepRequest.HAND_ON -> "${person ?: "Somebody else"} has $number now."
        DeliveryStepRequest.DONE -> if (how == DeliveryStepRequest.COLLECTED) "$number is done." else "$number is delivered."
        else ->
            when {
                why == DeliveryStepRequest.NOT_LEFT -> "$number is back to packed. $customer hears that it hasn't left yet."
                // Being cancelled already: they were told of that.
                order.delivery?.isCalledOff == true -> "$number is back at the shop."
                else -> "$customer knows $number couldn't be delivered."
            }
    }
}

/** What became of its money, and whether that is bad news. */
private fun leftOutWords(
    refund: LeaveOutRefundDto?,
    customer: String,
): Pair<String, Boolean> =
    when (refund?.status) {
        null -> "It stands on the order." to false
        "refused" -> "It stands on the order. Its money didn't go back${refund.text?.let { ": $it" } ?: "."}" to true
        "pending" -> "${refund.amountText} is being given back to $customer." to false
        else -> "${refund.amountText} went back to $customer." to false
    }

/** It isn't waiting at the counter for its customer: it left the shop, or came back. */
internal val BusinessOrderDto.hasLeft: Boolean
    get() = status == OrderStatus.READY && delivery?.state in setOf(DeliveryState.OUT, DeliveryState.BACK)

/** One that came back, is late or is being cancelled comes first: it waits for somebody to decide. The others stay as they were. */
internal fun decisionsFirst(orders: List<BusinessOrderDto>): List<BusinessOrderDto> {
    val (waiting, others) = orders.partition { it.delivery?.run { state == DeliveryState.BACK || isLate || isCalledOff } == true }
    return waiting + others
}

/** " Hal is told to bring it back.", where cancelling it calls somebody back. */
internal val BusinessOrderDto.toldToBringItBack: String
    get() {
        val brought = delivery?.takeIf { status !in OrderStatus.CLOSED && it.state == DeliveryState.OUT && !it.isCalledOff } ?: return ""
        return " ${brought.by?.firstName ?: "Whoever has it"} is told to bring it back."
    }

/** What a sheet about its money rests on: whether it is new, open or over, and what went back or was left out. */
internal fun footingOf(order: BusinessOrderDto): String {
    val stage =
        when (order.status) {
            OrderStatus.PLACED -> "new"
            in OrderStatus.CLOSED -> order.status
            else -> "open"
        }
    return "$stage ${order.delivery?.leftOut.orEmpty().size}"
}
