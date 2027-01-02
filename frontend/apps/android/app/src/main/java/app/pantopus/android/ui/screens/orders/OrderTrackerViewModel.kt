@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.OrderDeliveryRepository
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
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
import javax.inject.Inject

/** Nav arg of the tracker: the order's id. */
const val ORDER_TRACKER_ID_KEY = "orderId"

data class OrderTrackerUi(
    val order: BuyerOrderDto? = null,
    val failed: String? = null,
    val refreshing: Boolean = false,
    val cancelling: Boolean = false,
    val renewingCode: Boolean = false,
    /** "Yes, it arrived" is on its way. */
    val arriving: Boolean = false,
    /** "I'm here" is on its way, and why it wasn't taken (OrderCarSide.kt). */
    val sayingHere: Boolean = false,
    val hereProblem: String? = null,
    /** What they are typing for it; kept through a turn of the phone, and nowhere else. */
    val hereDraft: CarSideDraft = CarSideDraft(),
)

/** One order as its buyer follows it: live over the socket, and read again now and then in case that is lost. */
@HiltViewModel
class OrderTrackerViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val bags: StorefrontBagStore,
        private val deliveries: OrderDeliveryRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val orderId: String = saved.get<String>(ORDER_TRACKER_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderTrackerUi())
        val ui: StateFlow<OrderTrackerUi> = _ui.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private val _again = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** "Order again": the business's page opens, and asks before it replaces a bag that is there. */
        val again: SharedFlow<String> = _again.asSharedFlow()

        private var watchJob: Job? = null
        private var readJob: Job? = null

        init {
            viewModelScope.launch { orders.orderStatus.filter { it.orderId == orderId }.collect { read() } }
        }

        fun resume() {
            read()
            watchJob?.cancel()
            watchJob =
                viewModelScope.launch {
                    while (true) {
                        delay(READ_AGAIN_MS)
                        val order = _ui.value.order
                        // Also after pickup, while they wait for the shop's answer or for the money, and once it ended, while its
                        // card is being settled.
                        val waits = order?.help?.state in WAITS_FOR || order?.returns?.state in ReturnState.OPEN
                        if (order?.isOpen != false || waits || order.isSettling) read()
                    }
                }
        }

        fun pause() {
            watchJob?.cancel()
        }

        fun refresh() {
            _ui.update { it.copy(refreshing = true) }
            read()
        }

        /** The order as an answer to "Something was wrong" left it; a read that began before it can't put the older one back. */
        fun take(order: BuyerOrderDto) {
            readJob?.cancel()
            _ui.update { it.copy(order = order, failed = null, refreshing = false) }
        }

        fun retry() {
            _ui.update { it.copy(failed = null) }
            read()
        }

        private fun read() {
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    when (val result = orders.order(orderId)) {
                        is NetworkResult.Success ->
                            _ui.update {
                                // The car's side of it changed: what went wrong before isn't so any more.
                                val same = it.order?.carSide == result.data.carSide
                                val problem = it.hereProblem.takeIf { same }
                                it.copy(order = result.data, failed = null, refreshing = false, hereProblem = problem)
                            }
                        is NetworkResult.Failure ->
                            _ui.update {
                                // Not theirs to see any more: its address and tracking number leave the screen too.
                                val gone = result.error == NetworkError.NotFound || result.error is NetworkError.Forbidden
                                val order = it.order.takeUnless { gone }
                                val words =
                                    if (gone) {
                                        "This order isn't here. It may belong to another account."
                                    } else {
                                        result.error.commerceProblem("Couldn't open this order. Try again.").message
                                    }
                                it.copy(order = order, refreshing = false, failed = words.takeIf { order == null })
                            }
                    }
                }
        }

        /** While nobody has accepted it: the hold, the stock and the coupon are let go before the answer. */
        fun cancel() {
            if (_ui.value.cancelling) return
            _ui.update { it.copy(cancelling = true) }
            viewModelScope.launch {
                when (val result = orders.cancel(orderId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(order = result.data, cancelling = false) }
                    is NetworkResult.Failure -> {
                        val problem = result.error.commerceProblem("Couldn't cancel it. Try again.")
                        _ui.update { it.copy(cancelling = false) }
                        read()
                        _notices.emit(
                            if (problem.code == CommerceCode.ALREADY_CLOSED) {
                                "They've already answered, so it can't be cancelled here. Message them instead."
                            } else {
                                problem.message
                            },
                        )
                    }
                }
            }
        }

        /** The buyer's word that a parcel arrived: the shop is paid 48 hours after it. */
        fun arrived() {
            if (_ui.value.arriving) return
            _ui.update { it.copy(arriving = true) }
            viewModelScope.launch {
                when (val result = deliveries.arrived(orderId)) {
                    is NetworkResult.Success -> {
                        take(result.data)
                        _ui.update { it.copy(arriving = false) }
                        _notices.emit("Thanks. Your order is finished.")
                    }
                    is NetworkResult.Failure -> {
                        // It came back, or was called off, a moment ago: the page shows how it stands.
                        _ui.update { it.copy(arriving = false) }
                        read()
                        _notices.emit(result.error.commerceProblem("That didn't go through. Try again.").message)
                    }
                }
            }
        }

        /** A new pickup code: the one before stops working at once. */
        fun renewCode() {
            if (_ui.value.renewingCode) return
            _ui.update { it.copy(renewingCode = true) }
            viewModelScope.launch {
                when (val result = orders.newPickupCode(orderId)) {
                    is NetworkResult.Success -> {
                        readJob?.cancel()
                        _ui.update { it.copy(order = result.data, renewingCode = false, refreshing = false) }
                        _notices.emit("Your new code is ready. The one before no longer works.")
                    }
                    is NetworkResult.Failure -> {
                        _ui.update { it.copy(renewingCode = false) }
                        read()
                        _notices.emit(result.error.commerceProblem("Couldn't get a new code. Try again.").message)
                    }
                }
            }
        }

        /** Typed on, "Change it" or "Keep it": what was wrong before isn't said any more. */
        fun draftHere(draft: CarSideDraft) = _ui.update { it.copy(hereDraft = draft, hereProblem = null) }

        /** "I'm here", at the car, with what they should look for; null: not there yet. */
        fun sayHere(word: String?) {
            if (_ui.value.sayingHere) return
            _ui.update { it.copy(sayingHere = true, hereProblem = null) }
            viewModelScope.launch {
                when (val result = orders.sayHere(orderId, word)) {
                    is NetworkResult.Success -> {
                        readJob?.cancel()
                        _ui.update {
                            it.copy(order = result.data, sayingHere = false, refreshing = false, hereDraft = CarSideDraft())
                        }
                    }
                    is NetworkResult.Failure -> {
                        val problem = result.error.commerceProblem("Couldn't tell them. Try again.")
                        read()
                        readJob?.join()
                        // Only the answer may have been lost: then the order says that they have it.
                        val done = _ui.value.order?.carSide?.says(word) == true
                        _ui.update {
                            it.copy(
                                sayingHere = false,
                                hereProblem = problem.message.takeUnless { done },
                                hereDraft = if (done) CarSideDraft() else it.hereDraft,
                            )
                        }
                    }
                }
            }
        }

        fun orderAgain() {
            val order = _ui.value.order ?: return
            val business = order.business?.id ?: return
            viewModelScope.launch {
                if (bags.wantAgain(order)) _again.emit(business) else _notices.emit("None of this is on their page any more.")
            }
        }

        private companion object {
            const val READ_AGAIN_MS = 15_000L
            val WAITS_FOR = setOf("asked", "agreed")
        }
    }

/** Asks for an order's things at their business again; false when none of them can still be there. */
internal fun StorefrontBagStore.wantAgain(order: BuyerOrderDto): Boolean {
    val business = order.business?.id ?: return false
    if (order.items.orEmpty().none { it.catalogItemId != null }) return false
    wantAgain(business, bagLines(order))
    return true
}
