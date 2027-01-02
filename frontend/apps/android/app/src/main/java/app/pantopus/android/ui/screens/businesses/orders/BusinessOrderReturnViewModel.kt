@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.ReturnAnswerRequest
import app.pantopus.android.data.api.models.orders.ReturnCameBackRequest
import app.pantopus.android.data.api.models.orders.ReturnPhotoDto
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.data.api.models.orders.ShopReturnDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.orders.OrderAnswer
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.mayHaveGone
import app.pantopus.android.data.orders.returnProblem
import app.pantopus.android.ui.screens.businesses.money.MoneyText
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
import java.util.UUID
import javax.inject.Inject

/** What the ticket of an order somebody wants to send back may ask for. */
data class TicketReturnActions(
    val accept: () -> Unit = {},
    val sayNo: () -> Unit = {},
    val cameBack: () -> Unit = {},
    val photo: suspend () -> NetworkResult<ReturnPhotoDto> = { NetworkResult.Success(ReturnPhotoDto()) },
)

/** The two things a shop says about a return on a sheet. */
enum class ReturnStep { SayNo, CameBack }

/** The open sheet: about which order and return, and the request's own id, kept for every retry. */
data class AskedReturn(
    val orderId: String,
    val returnId: String,
    val step: ReturnStep,
    val clientRequestId: String,
)

data class OrderReturnAnswerUi(
    val asked: AskedReturn? = null,
    val working: Set<String> = emptySet(),
    val note: String = "",
    val condition: String? = null,
    val restock: Boolean? = null,
    val part: Boolean = false,
    val amount: String = "",
    val photo: ByteArray? = null,
    /** The photo is at the shop's already: a retry doesn't send it again. */
    val photoSent: Boolean = false,
    val problem: String? = null,
) {
    override fun toString(): String = "OrderReturnAnswerUi(step=${asked?.step})"

    /** What "Part of it" says, where it can be given back; null otherwise. */
    fun partCents(returned: ShopReturnDto): Int? =
        MoneyText.centsFromDollars(amount)?.takeIf { it > 0 && it <= (returned.maxRefundCents ?: Int.MAX_VALUE) }

    /** Everything that is needed is said. */
    fun ready(returned: ShopReturnDto): Boolean =
        condition != null &&
            (returned.canRestock != true || restock != null) &&
            (!part || partCents(returned) != null && note.isNotBlank())
}

/** A shop's answers to somebody who wants to send something back, and the refund once it is in hand. */
@HiltViewModel
class BusinessOrderReturnViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        network: NetworkMonitor,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()

        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(OrderReturnAnswerUi())
        val ui: StateFlow<OrderReturnAnswerUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BusinessOrderDto>(extraBufferCapacity = 8)

        /** An order as the server answered it: the queue takes it over. */
        val changed: SharedFlow<BusinessOrderDto> = _changed.asSharedFlow()

        private val _notices = MutableSharedFlow<OrdersNotice>(extraBufferCapacity = 4)
        val notices: SharedFlow<OrdersNotice> = _notices.asSharedFlow()

        init {
            viewModelScope.launch { orders.queueEnded().filter { it == businessId }.collect { _ui.value = OrderReturnAnswerUi() } }
        }

        fun ticketActions(order: BusinessOrderDto): TicketReturnActions =
            TicketReturnActions(
                accept = { accept(order) },
                sayNo = { open(order, ReturnStep.SayNo) },
                cameBack = { open(order, ReturnStep.CameBack) },
                photo = { orders.shopReturnPhoto(businessId, order.id) },
            )

        private fun open(
            order: BusinessOrderDto,
            step: ReturnStep,
        ) {
            val returnId = order.orderReturn?.id ?: return
            _ui.update {
                OrderReturnAnswerUi(asked = AskedReturn(order.id, returnId, step, UUID.randomUUID().toString()), working = it.working)
            }
        }

        fun close() = _ui.update { if (it.asked?.orderId in it.working) it else OrderReturnAnswerUi(working = it.working) }

        /** What the open sheet says isn't so any more. */
        fun movedMeanwhile(orderNumber: String) {
            if (_ui.value.asked?.orderId in _ui.value.working) return
            close()
            say(movedWords(orderNumber))
        }

        fun note(typed: String) = _ui.update { it.copy(note = typed.take(MOST_NOTE), problem = null) }

        fun condition(key: String) = _ui.update { it.copy(condition = key, problem = null) }

        fun restock(yes: Boolean) = _ui.update { it.copy(restock = yes, problem = null) }

        fun part(part: Boolean) = _ui.update { it.copy(part = part, problem = null) }

        fun amount(typed: String) = _ui.update { it.copy(amount = typed.take(MOST_AMOUNT), problem = null) }

        fun photo(jpeg: ByteArray?) = _ui.update { it.copy(photo = jpeg, photoSent = false, problem = null) }

        fun unreadable() = _ui.update { it.copy(problem = "That photo couldn't be read. Try another.") }

        private fun accept(order: BusinessOrderDto) {
            val returnId = order.orderReturn?.id ?: return
            send(order, went = { it.state == ReturnState.ACCEPTED }, done = { "${nameOf(order)} is told. Refund once you have it back." }) {
                orders.answerReturn(businessId, order.id, ReturnAnswerRequest(returnId, yes = true))
            }
        }

        fun sayNo(order: BusinessOrderDto) {
            val ui = _ui.value
            val asked = ui.asked ?: return
            val note = ui.note.trim().ifEmpty { return }
            send(order, went = { it.state == ReturnState.DECLINED }, done = { "${nameOf(order)} is told why." }) {
                orders.answerReturn(businessId, order.id, ReturnAnswerRequest(asked.returnId, yes = false, note = note))
            }
        }

        /** "Refund $19.60": the photo goes first, then what came back. */
        fun cameBack(order: BusinessOrderDto) {
            val ui = _ui.value
            val asked = ui.asked ?: return
            val returned = order.orderReturn ?: return
            if (!ui.ready(returned)) return
            val request =
                ReturnCameBackRequest(
                    id = asked.returnId,
                    clientRequestId = asked.clientRequestId,
                    condition = ui.condition ?: return,
                    restock = returned.canRestock == true && ui.restock == true,
                    amountCents = ui.partCents(returned).takeIf { ui.part },
                    note = ui.note.trim().takeIf { ui.part },
                )
            val photo = ui.photo.takeIf { ui.part && !ui.photoSent }
            send(order, went = { it.state == ReturnState.REFUNDING || it.state == "refunded" }, done = ::refundWords) {
                val sent = photo?.let { orders.sendReturnPhoto(businessId, order.id, asked.returnId, it) }
                if (sent != null && sent.error == null) _ui.update { it.copy(photoSent = true) }
                // A photo that didn't arrive stops here: the refund isn't made without what was meant to go with it.
                if (sent?.error != null) sent else orders.returnCameBack(businessId, order.id, request)
            }
        }

        /** It can wait for the shop's balance: then nothing went out yet, and the server says why. */
        private fun refundWords(returned: ShopReturnDto?): String =
            if (returned?.state == "refunded") {
                "Refund sent."
            } else {
                returned?.line ?: "Saved. The refund goes out as soon as it can."
            }

        private fun send(
            order: BusinessOrderDto,
            went: (ShopReturnDto) -> Boolean,
            done: (ShopReturnDto?) -> String,
            call: suspend () -> OrderAnswer<BusinessOrderDto>,
        ) {
            if (order.id in _ui.value.working) return
            if (!online.value) {
                val words = "You're offline. Nothing was sent."
                if (_ui.value.asked == null) say(words, bad = true) else _ui.update { it.copy(problem = words) }
                return
            }
            _ui.update { it.copy(working = it.working + order.id, problem = null) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: it was taken, or it wasn't.
                val answer = withContext(NonCancellable) { call() }
                val error = answer.error
                val unheard = error?.mayHaveGone(answer.order != null) == true
                val now = answer.order ?: if (unheard) readAgain(order.id) else null
                val returned = now?.orderReturn
                val worked = error == null || (unheard && returned != null && went(returned))
                // A refusal brings the ticket as it is, also once the customer kept it and there is no return left.
                if (now != null && (returned != null || answer.order != null)) _changed.emit(now)
                settle(order.id, error.returnProblem(worked, answer.order != null, returned != null, FAILED, UNSURE), done(returned))
            }
        }

        private suspend fun readAgain(orderId: String) = (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.data?.order

        /** With no [problem] it went through: its sheet closes and [done] is said. */
        private fun settle(
            orderId: String,
            problem: String?,
            done: String,
        ) {
            val sheet = _ui.value.asked?.orderId == orderId
            _ui.update {
                if (problem == null && sheet) {
                    OrderReturnAnswerUi(working = it.working - orderId)
                } else {
                    it.copy(working = it.working - orderId, problem = problem.takeIf { sheet })
                }
            }
            if (problem == null) {
                say(done)
            } else if (!sheet) {
                say(problem, bad = true)
            }
        }

        private fun say(
            words: String,
            bad: Boolean = false,
        ) {
            _notices.tryEmit(OrdersNotice(words, bad = bad))
        }

        private companion object {
            const val MOST_NOTE = 200
            const val MOST_AMOUNT = 12
            const val FAILED = "That didn't go through. Try again."
            const val UNSURE = "We couldn't tell if that went through. Trying again is safe."
        }
    }
