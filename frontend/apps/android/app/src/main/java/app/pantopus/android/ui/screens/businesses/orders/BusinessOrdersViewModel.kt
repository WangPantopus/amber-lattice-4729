@file:Suppress("PackageNaming", "TooManyFunctions", "LargeClass")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.businesses.CatalogOptionCountsDto
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountRequest
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountsRequest
import app.pantopus.android.data.api.models.orders.BusinessOrderCountsDto
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.data.api.models.orders.ItemStockDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.RefundOrderRequest
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.RefundQuestion
import app.pantopus.android.data.orders.SentRefund
import app.pantopus.android.data.orders.SentRefunds
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.ui.screens.businesses.money.MoneyText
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
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import javax.inject.Inject

/** Nav args of the orders screen: the business, and the order a notice or link opened it for. */
const val BUSINESS_ORDERS_ID_KEY = "businessId"
const val BUSINESS_ORDERS_ORDER_KEY = "orderId"

/** In an order's place: the orders whose customer asks for the money back. */
const val REFUND_ASKS = "refund_asks"

/** The same of things that wait to be sent back. */
const val RETURN_ASKS = "return_asks"

/** Where an order stands at the counter. */
enum class OrdersQueueTab(
    val label: String,
    val key: String,
) {
    /** Whose customer asks for the money back, the first to run out first; there while somebody does. */
    Refunds("Refunds asked for", "refund_asks"),

    /** Whose customer wants to send something back; there while a return waits for the shop. */
    Returns("Returns", "return_asks"),
    New("New", "new"),

    /** Orders for later still to come, the soonest first; a new one waits under [New] too until it is answered. */
    Scheduled("Scheduled", "scheduled"),
    InProgress("In progress", "in_progress"),
    Ready("Ready", "ready"),

    /** Left the shop to be brought, or came back from it; there while one is. */
    OnTheWay("On its way", "on_the_way"),
    Completed("Completed", "completed"),
    ;

    companion object {
        fun of(status: String): OrdersQueueTab =
            when (status) {
                OrderStatus.PLACED, OrderStatus.PENDING_PAYMENT -> New
                OrderStatus.ACCEPTED, OrderStatus.PREPARING -> InProgress
                OrderStatus.READY -> Ready
                else -> Completed
            }

        fun of(order: BusinessOrderDto): OrdersQueueTab = if (order.hasLeft) OnTheWay else of(order.status)
    }
}

/** What the orders screen has open over the queue. */
sealed interface OrdersSheet {
    data object Pause : OrdersSheet

    data object Stock : OrdersSheet

    /** What people can order, to tick. */
    data object Orderable : OrdersSheet

    data object Settings : OrdersSheet

    /** Declining a new order, or cancelling one already accepted. */
    data class Decline(val orderId: String) : OrdersSheet

    /** [askId]: the customer's request it answers; null when the shop refunds by itself. */
    data class Refund(val orderId: String, val askId: String? = null) : OrdersSheet

    /** "We can't refund this", to a customer who asked for the money. */
    data class SayNo(val orderId: String) : OrdersSheet
}

/** What stands in the refund sheet in place of its form. */
sealed interface RefundStep {
    /** Its answer never came. Nothing else is refunded on the order before it is known what became of it. */
    data class Unsure(val sent: SentRefund, val again: Boolean = false) : RefundStep

    /** The customer took the request back, or it ended, a moment before. */
    data class Gone(val question: RefundQuestion, val amountCents: Int?, val giveRewardBack: Boolean? = null) : RefundStep

    /**
     * Something was refunded, or the request was answered, while the sheet was open: nothing in it is so any more. [waits]:
     * another refund is still going through, and what it was takes the place of [words].
     */
    data class Moved(val words: String, val waits: Boolean = false) : RefundStep
}

data class StockRow(
    val id: String,
    val name: String,
    val priceCents: Int?,
    val kind: String?,
    val inStock: Boolean,
    val provider: String?,
    val left: Int?,
    val groups: List<CatalogModifierGroupDto> = emptyList(),
    /** Where each size is counted: what is left of each. */
    val counts: CatalogOptionCountsDto? = null,
) {
    /** Counted by size with none left: its own switch can't say how many, so the sizes are asked. */
    val asksBySize: Boolean get() = counts != null && left == 0
}

data class OrdersStockUi(
    val rows: List<StockRow>? = null,
    val error: String? = null,
    val working: Set<String> = emptySet(),
)

/** Which items people could order as they are ([rows]), and which need their sizes or colors first ([incomplete]). */
data class OrdersOrderableUi(
    val rows: List<StockRow>? = null,
    val incomplete: List<StockRow> = emptyList(),
    /** None starts ticked: one kept off on purpose looks like one nobody has thought about. */
    val ticked: Set<String> = emptySet(),
    val error: String? = null,
    val saving: Boolean = false,
) {
    val everyTicked: Boolean get() = !rows.isNullOrEmpty() && ticked.size == rows.size
}

data class BusinessOrdersUi(
    val loading: Boolean = true,
    /** The queue couldn't be read and there is nothing to show instead. */
    val failed: String? = null,
    val refreshing: Boolean = false,
    val tab: OrdersQueueTab = OrdersQueueTab.New,
    val active: List<BusinessOrderDto> = emptyList(),
    val closed: List<BusinessOrderDto> = emptyList(),
    /** The orders of [OrdersQueueTab.Refunds], whatever their state. */
    val asking: List<BusinessOrderDto> = emptyList(),
    /** The orders of [OrdersQueueTab.Returns]. */
    val returning: List<BusinessOrderDto> = emptyList(),
    val closedLoaded: Boolean = false,
    val closedMore: Boolean = false,
    val counts: BusinessOrderCountsDto = BusinessOrderCountsDto(),
    val settings: CommerceSettingsDto? = null,
    /** Minutes picked for an order not accepted yet. */
    val prep: Map<String, Int> = emptyMap(),
    val working: Set<String> = emptySet(),
    /** Why the last pickup code typed for an order wasn't taken, by its id. */
    val codeProblems: Map<String, String> = emptyMap(),
    /** How far the server's clock is ahead of this phone's, for the countdowns. */
    val clockAheadMs: Long = 0,
    /** A pickup order was just paid at the counter and cards aren't on yet: its total. */
    val unlockTotal: String? = null,
    val sheet: OrdersSheet? = null,
    val stock: OrdersStockUi = OrdersStockUi(),
    val orderable: OrdersOrderableUi = OrdersOrderableUi(),
    /** They may change items (`catalog.edit`), which an Editor may without the settings; null until it is asked. */
    val editsItems: Boolean? = null,
    val savingSettings: Boolean = false,
    val sheetError: String? = null,
    val refund: RefundStep? = null,
    /**
     * What was refunded already when the refund sheet opened: the figure the person decides by. It goes along with their
     * refund, so one a colleague makes meanwhile isn't followed by a second (`409 REFUND_STATE_CHANGED`).
     */
    val refundSeen: Int = 0,
    /** The order a notice opened the screen for. */
    val focusId: String? = null,
) {
    /** The tabs there are: Scheduled only from a server that counts orders for later. */
    val tabs: List<OrdersQueueTab>
        get() =
            OrdersQueueTab.entries.filter {
                when (it) {
                    OrdersQueueTab.Scheduled -> counts.scheduled != null
                    // It stays while it is looked at, also when the last one was just answered.
                    OrdersQueueTab.Refunds -> (counts.refundAsks ?: 0) > 0 || tab == it
                    OrdersQueueTab.Returns -> (counts.returnAsks ?: 0) > 0 || tab == it
                    OrdersQueueTab.OnTheWay -> tab == it || active.any(BusinessOrderDto::hasLeft)
                    else -> true
                }
            }

    fun orders(tab: OrdersQueueTab): List<BusinessOrderDto> =
        when (tab) {
            OrdersQueueTab.Completed -> closed
            OrdersQueueTab.Refunds -> asking
            OrdersQueueTab.Returns -> returning
            OrdersQueueTab.Scheduled -> active.filter(::isToCome).sortedBy { commerceInstant(it.scheduledForAt) }
            // Accepted for later with nothing to do yet: it waits under Scheduled, not among what is being made.
            OrdersQueueTab.InProgress -> active.filter { OrdersQueueTab.of(it.status) == tab && it.scheduledHold != true }
            OrdersQueueTab.Ready -> carsFirst(active.filter { OrdersQueueTab.of(it) == tab })
            OrdersQueueTab.OnTheWay -> decisionsFirst(active.filter(BusinessOrderDto::hasLeft))
            else -> active.filter { OrdersQueueTab.of(it.status) == tab }
        }

    /** As the server's `scheduled` filter reads it: placed or accepted, with its pickup window still ahead. */
    private fun isToCome(order: BusinessOrderDto): Boolean {
        if (order.status != OrderStatus.PLACED && order.status != OrderStatus.ACCEPTED) return false
        val at = commerceInstant(order.scheduledForAt) ?: return false
        return at.toEpochMilli() > System.currentTimeMillis() + clockAheadMs
    }

    fun count(tab: OrdersQueueTab): Int =
        when (tab) {
            OrdersQueueTab.New -> counts.placed
            OrdersQueueTab.InProgress -> (counts.inProgress - active.count { it.scheduledHold == true }).coerceAtLeast(0)
            // The server counts one that is on its way among the ready ones.
            OrdersQueueTab.Ready -> (counts.ready - active.count(BusinessOrderDto::hasLeft)).coerceAtLeast(0)
            OrdersQueueTab.OnTheWay -> active.count(BusinessOrderDto::hasLeft)
            OrdersQueueTab.Scheduled -> counts.scheduled ?: 0
            OrdersQueueTab.Completed -> 0
            OrdersQueueTab.Refunds -> counts.refundAsks ?: 0
            OrdersQueueTab.Returns -> counts.returnAsks ?: 0
        }

    /** Whether they may choose what people can order: by their right to the items, else by the settings'. */
    val mayChoose: Boolean get() = editsItems ?: (settings?.canEdit == true)

    fun order(id: String): BusinessOrderDto? = (active + asking + returning + closed).firstOrNull { it.id == id }

    /** Somebody else refunded while this one was still deciding: what happened, in words; null while the sheet is as it was. */
    val refundedMeanwhile: String?
        get() {
            val open = refund == null || (refund as? RefundStep.Moved)?.waits == true
            val deciding = (sheet as? OrdersSheet.Refund)?.orderId?.takeIf { open && it !in working } ?: return null
            // An order that doesn't say what was refunded says nothing of a refund, and isn't one with none.
            val since = (order(deciding)?.refundedCents ?: return null) - refundSeen
            return when {
                since == 0 -> null
                since > 0 -> "${MoneyText.money(since)} was refunded a moment ago"
                else -> "This order changed a moment ago"
            }
        }

    fun prepFor(order: BusinessOrderDto): Int = prep[order.id] ?: order.prepMinutes ?: settings?.defaultPrepMinutes ?: DEFAULT_PREP

    companion object {
        const val DEFAULT_PREP = 15
    }
}

/**
 * The counter's live queue (`orders.manage`). It is read whole when the screen opens, then kept up by the business's
 * orders room; while that room isn't connected it is read again every few seconds, so no order waits on a lost socket.
 * Every button's answer is the server's own order, and an order somebody else moved on is simply read again.
 */
@HiltViewModel
class BusinessOrdersViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val catalog: BusinessCatalogRepository,
        private val sentRefunds: SentRefunds,
        private val team: BusinessTeamRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()
        private val opensOrder: String? = savedStateHandle.get<String>(BUSINESS_ORDERS_ORDER_KEY)?.takeIf { it.isNotBlank() }

        private val _ui = MutableStateFlow(BusinessOrdersUi(focusId = opensOrder))
        val ui: StateFlow<BusinessOrdersUi> = _ui.asStateFlow()

        private val _notices = MutableSharedFlow<OrdersNotice>(extraBufferCapacity = 4)
        val notices: SharedFlow<OrdersNotice> = _notices.asSharedFlow()

        private var readJob: Job? = null
        private var closedJob: Job? = null
        private var liveJob: Job? = null
        private var closedCursor: String? = null
        private var focusDone = opensOrder == null

        /** Counts what the server said of single orders, and when each was last heard of: a list asked for before that is behind. */
        private var heardCount = 0
        private val heardAt = mutableMapOf<String, Int>()

        init {
            viewModelScope.launch {
                orders.queueEvents().collect { event -> event.order?.let { arrived(it, event.pendingOrdersCount) } }
            }
            // Their place on the team ended, or no longer has the orders: the next read says so, and empties the screen.
            viewModelScope.launch {
                orders.queueEnded().filter { it == businessId }.collect {
                    joined = false
                    readJob?.cancel()
                    read()
                }
            }
            // Heard live or read again: the refund sheet's amounts go as soon as they aren't so any more.
            viewModelScope.launch {
                _ui.map { it.refundedMeanwhile }.distinctUntilChanged().collect { words ->
                    if (words == null) return@collect
                    _ui.update { if (it.refundedMeanwhile == null) it else it.copy(refund = RefundStep.Moved(words), sheetError = null) }
                }
            }
        }

        /** The screen is in front: read the queue and stay in the room until it leaves. */
        fun resume() {
            itemsRightAsked = false
            read()
            if (_ui.value.closedLoaded) readClosed(first = true)
            liveJob?.cancel()
            liveJob =
                viewModelScope.launch {
                    launch {
                        // Every connection is a new one to the server: the room is joined again, and what was missed is read.
                        var first = true
                        orders.connection.collect { state ->
                            joined = state == SocketManager.ConnectionState.Connected && orders.joinQueue(businessId)
                            if (joined && !first) read()
                            first = false
                        }
                    }
                    while (true) {
                        delay(if (joined) SLOW_READ_MS else FAST_READ_MS)
                        read()
                    }
                }
        }

        private var joined = false

        fun pause() {
            liveJob?.cancel()
            liveJob = null
            joined = false
            orders.leaveQueue(businessId)
        }

        fun refresh() {
            _ui.update { it.copy(refreshing = true) }
            read()
            if (_ui.value.tab == OrdersQueueTab.Completed) readClosed(first = true)
        }

        fun retry() {
            _ui.update { it.copy(loading = true, failed = null) }
            read()
        }

        fun select(tab: OrdersQueueTab) {
            _ui.update { it.copy(tab = tab) }
            if (tab == OrdersQueueTab.Completed && !_ui.value.closedLoaded) readClosed(first = true)
        }

        // ---- reading ----

        private fun read() {
            if (readJob?.isActive == true) return
            readJob =
                viewModelScope.launch {
                    val asked = heardCount
                    var found = emptyList<BusinessOrderDto>()
                    var cursor: String? = null
                    var page = 0
                    do {
                        when (val result = orders.queue(businessId, "active", cursor)) {
                            is NetworkResult.Failure -> return@launch readFailed(result.error)
                            is NetworkResult.Success -> {
                                found = found + result.data.orders.orEmpty()
                                cursor = result.data.nextCursor
                                _ui.update { ui ->
                                    ui.copy(
                                        counts = result.data.counts ?: countsOf(found),
                                        settings = result.data.commerceSettings ?: ui.settings,
                                        clockAheadMs = clockAhead(result.data.serverTime) ?: ui.clockAheadMs,
                                    )
                                }
                                askItemsRight()
                            }
                        }
                        page += 1
                    } while (cursor != null && page < MAX_PAGES)
                    // A long queue's last pages may hold orders for later that this read stopped short of.
                    if (cursor != null && (_ui.value.counts.scheduled ?: 0) > 0) {
                        val later = orders.queue(businessId, OrdersQueueTab.Scheduled.key) as? NetworkResult.Success
                        found = found + later?.data?.orders.orEmpty()
                    }
                    val before = _ui.value
                    val list = withNewer(found.distinctBy(BusinessOrderDto::id), asked)
                    _ui.update {
                        val counts = if (list.behind) it.counts.after(list.orders) else it.counts
                        it.copy(active = list.orders, counts = counts, loading = false, refreshing = false, failed = null)
                    }
                    closeGone(before)
                    readAsking()
                    readReturning()
                    openFocused()
                }
        }

        private class Read(val orders: List<BusinessOrderDto>, val behind: Boolean)

        /** What the server said of an order after this list was asked for stands: also that it is over. */
        private fun withNewer(
            list: List<BusinessOrderDto>,
            asked: Int,
        ): Read {
            val newer = heardAt.filterValues { it > asked }.keys
            if (newer.isEmpty()) return Read(list, behind = false)
            val held = _ui.value.active.filter { it.id in newer }.associateBy { it.id }
            val inPlace = list.mapNotNull { if (it.id in newer) held[it.id] else it }
            val ids = inPlace.map { it.id }.toSet()
            return Read(inPlace + held.values.filter { it.id !in ids }, behind = true)
        }

        private fun BusinessOrderCountsDto.after(active: List<BusinessOrderDto>) =
            countsOf(active).copy(scheduled = scheduled, refundAsks = refundAsks, returnAsks = returnAsks)

        /** A colleague finished it while nothing was heard: a sheet about its money doesn't come back with it later. */
        private fun closeGone(before: BusinessOrdersUi) {
            val now = _ui.value
            val id =
                when (val sheet = now.sheet) {
                    is OrdersSheet.Decline -> sheet.orderId
                    is OrdersSheet.Refund -> sheet.orderId.takeIf { now.refund == null }
                    else -> null
                } ?: return
            val gone = before.active.firstOrNull { it.id == id && it.isSent } ?: return
            if (id !in now.working && now.order(id) == null) movedMeanwhile(gone)
        }

        /** They come all at once, and only while there are any. */
        private suspend fun readAsking() {
            if ((_ui.value.counts.refundAsks ?: 0) == 0) return _ui.update { it.copy(asking = emptyList()) }
            val read = orders.queue(businessId, OrdersQueueTab.Refunds.key) as? NetworkResult.Success ?: return
            _ui.update { it.copy(asking = read.data.orders.orEmpty()) }
        }

        private suspend fun readReturning() {
            if ((_ui.value.counts.returnAsks ?: 0) == 0) return _ui.update { it.copy(returning = emptyList()) }
            val read = orders.queue(businessId, OrdersQueueTab.Returns.key) as? NetworkResult.Success ?: return
            _ui.update { it.copy(returning = read.data.orders.orEmpty()) }
        }

        private fun readFailed(error: NetworkError) {
            val problem = error.commerceProblem(READ_FAILED)
            val words = if (error == NetworkError.NotFound) NOT_HERE else problem.message
            if (error == NetworkError.NotFound || error is NetworkError.Forbidden) {
                // Not theirs to see (any more): nothing of a customer stays, on the lists or on a sheet over them.
                closedCursor = null
                itemsRightAsked = false
                orders.noteNewOrders(businessId, 0)
                return _ui.update { BusinessOrdersUi(loading = false, failed = words, tab = it.tab, focusId = it.focusId) }
            }
            _ui.update {
                // What is on the screen stays: a counter with a queue in front of it doesn't lose it to one bad read.
                val blank = it.active.isEmpty() && it.loading
                it.copy(
                    loading = false,
                    refreshing = false,
                    failed = if (blank) words else null,
                )
            }
        }

        private fun readClosed(first: Boolean) {
            if (closedJob?.isActive == true) return
            val cursor = closedCursor.takeUnless { first }
            closedJob =
                viewModelScope.launch {
                    when (val result = orders.queue(businessId, "completed", cursor)) {
                        is NetworkResult.Success -> {
                            closedCursor = result.data.nextCursor
                            _ui.update { ui ->
                                val got = result.data.orders.orEmpty()
                                // The one a notice opened stays on top, however far down the list it would be.
                                val rows = ui.closed.filter { !first || it.id == ui.focusId && got.none { one -> one.id == it.id } }
                                ui.copy(
                                    closed = (rows + got).distinctBy(BusinessOrderDto::id),
                                    closedLoaded = true,
                                    closedMore = result.data.nextCursor != null,
                                    refreshing = false,
                                )
                            }
                        }
                        is NetworkResult.Failure -> {
                            _ui.update { it.copy(refreshing = false) }
                            _notices.emit(OrdersNotice(result.error.commerceProblem(READ_FAILED).message, bad = true))
                        }
                    }
                }
        }

        fun moreClosed() {
            if (_ui.value.closedMore) readClosed(first = false)
        }

        /** The order a notice was about: its tab comes up, read on its own when the queue doesn't hold it. */
        private suspend fun openFocused() {
            val id = opensOrder ?: return
            if (focusDone) return
            focusDone = true
            // A list, named in place of an order.
            val list = OrdersQueueTab.entries.firstOrNull { it.key == id && (id == REFUND_ASKS || id == RETURN_ASKS) }
            if (list != null) return select(list)
            val order =
                _ui.value.order(id)
                    ?: (orders.businessOrder(businessId, id) as? NetworkResult.Success)?.data?.order?.also(::put)
            if (order == null) {
                _notices.emit(OrdersNotice("That order isn't here any more.", bad = true))
                return
            }
            select(if (order.scheduledHold == true) OrdersQueueTab.Scheduled else OrdersQueueTab.of(order))
        }

        /** An order arrived, or moved on, in the room. The room's copy is everyone's: this person's own buttons are read. */
        private fun arrived(
            order: BusinessOrderDto,
            pending: Int?,
        ) {
            val known = _ui.value.order(order.id)
            put(order.keeping(known))
            pending?.let { count ->
                _ui.update { it.copy(counts = it.counts.copy(placed = count)) }
                orders.noteNewOrders(businessId, count)
            }
            if (known == null && order.status == OrderStatus.PLACED) {
                _notices.tryEmit(OrdersNotice("New order ${order.orderNumber}", newOrder = true))
            }
            viewModelScope.launch {
                (orders.businessOrder(businessId, order.id) as? NetworkResult.Success)?.let { put(it.data.order) }
            }
        }

        /**
         * The room's copy leaves out what went back and which gift card paid, because not everyone there may see it. Left out
         * isn't $0: what the server said last stays until this person's own copy is read.
         */
        private fun BusinessOrderDto.keeping(known: BusinessOrderDto?): BusinessOrderDto {
            if (known == null || refundedCents != null) return this
            return copy(
                refundedCents = known.refundedCents,
                refundedText = known.refundedText,
                returnedNote = known.returnedNote,
                giftCard = giftCard ?: known.giftCard,
                orderReturn = orderReturn ?: known.orderReturn,
            )
        }

        /** Puts the server's newest [order] where it now stands; the tab's badge, the menu and Today follow. */
        private fun put(order: BusinessOrderDto) {
            // An answer that was asked for before the step this screen shows.
            val shown = _ui.value.order(order.id)?.sentRev ?: 0
            if ((order.sentRev ?: 0) < shown) return
            heardCount += 1
            heardAt[order.id] = heardCount
            _ui.update { ui ->
                val open = order.status !in OrderStatus.CLOSED
                val active =
                    when {
                        !open -> ui.active.filterNot { it.id == order.id }
                        ui.active.any { it.id == order.id } -> ui.active.map { if (it.id == order.id) order else it }
                        else -> ui.active + order
                    }
                val closed =
                    when {
                        open -> ui.closed.filterNot { it.id == order.id }
                        ui.closed.any { it.id == order.id } -> ui.closed.map { if (it.id == order.id) order else it }
                        else -> listOf(order) + ui.closed
                    }
                val asking = ui.asking.map { if (it.id == order.id) order else it }
                val returning = ui.returning.map { if (it.id == order.id) order else it }
                val next = ui.copy(active = active, closed = closed, asking = asking, returning = returning)
                // Only a server that counts orders for later has a tab for them.
                val scheduled = ui.counts.scheduled?.let { next.orders(OrdersQueueTab.Scheduled).size }
                val counts = countsOf(active).copy(scheduled = scheduled, refundAsks = refundAsksAfter(ui, order))
                next.copy(counts = counts.copy(returnAsks = returnAsksAfter(ui, order)))
            }
            // Before the first read this phone knows only the one order.
            if (!_ui.value.loading) orders.noteNewOrders(businessId, _ui.value.counts.placed)
        }

        /** How many still wait, once [order] is as it is now; the next read counts again. */
        private fun refundAsksAfter(
            ui: BusinessOrdersUi,
            order: BusinessOrderDto,
        ): Int? {
            val before = ui.counts.refundAsks ?: return null
            val waited = ui.order(order.id)?.refundAsk?.state == ASKED
            val waits = order.refundAsk?.state == ASKED
            return (before + (if (waits) 1 else 0) - (if (waited) 1 else 0)).coerceAtLeast(0)
        }

        private fun returnAsksAfter(
            ui: BusinessOrdersUi,
            order: BusinessOrderDto,
        ): Int? {
            val before = ui.counts.returnAsks ?: return null
            val waited = ui.order(order.id)?.orderReturn?.state in RETURN_WAITS
            val waits = order.orderReturn?.state in RETURN_WAITS
            return (before + (if (waits) 1 else 0) - (if (waited) 1 else 0)).coerceAtLeast(0)
        }

        // ---- the counter's buttons ----

        fun setPrep(
            orderId: String,
            minutes: Int,
        ) = _ui.update { it.copy(prep = it.prep + (orderId to minutes)) }

        fun accept(order: BusinessOrderDto) {
            val minutes = _ui.value.prepFor(order)
            act(order.id, done = acceptedWords(order)) {
                orders.accept(businessId, order.id, minutes)
            }
        }

        private fun acceptedWords(order: BusinessOrderDto): String {
            val charged = order.isPrepaid && order.amountDueCents != 0
            return "Accepted ${order.orderNumber}" + if (charged) " and charged" else ""
        }

        fun setStatus(
            order: BusinessOrderDto,
            status: String,
        ) {
            val done =
                when (status) {
                    OrderStatus.READY ->
                        "${order.orderNumber} is " + if (order.isSent) "packed" else "ready. We told the customer."
                    OrderStatus.COMPLETED -> "${order.orderNumber} picked up"
                    OrderStatus.NO_SHOW -> "${order.orderNumber} marked not collected"
                    else -> null
                }
            act(order.id, done) { orders.setStatus(businessId, order.id, status) }
        }

        /**
         * An order that is brought or shipped, as the server answered its step. It left from here, or never did after all: the screen goes to the
         * list it is in now.
         */
        fun took(order: BusinessOrderDto) {
            put(order)
            val tab = _ui.value.tab
            val next = OrdersQueueTab.of(order)
            val follows = next == OrdersQueueTab.OnTheWay || next == OrdersQueueTab.Ready && tab == OrdersQueueTab.OnTheWay
            val looking = tab == OrdersQueueTab.Refunds || tab == OrdersQueueTab.Returns || tab == OrdersQueueTab.Completed
            if (follows && !looking) select(next)
        }

        /** What an open sheet about [order] says isn't true any more. */
        fun movedMeanwhile(order: BusinessOrderDto) {
            open(null)
            _notices.tryEmit(OrdersNotice(movedWords(order.orderNumber)))
        }

        /** Money taken at the counter for an order with a pickup code, or taken off it again. */
        fun recordPayment(
            order: BusinessOrderDto,
            paid: Boolean,
        ) {
            val total = order.totalText ?: order.orderNumber
            act(order.id, done = if (paid) "$total recorded for ${order.orderNumber}" else "The payment was taken off") {
                orders.counterPayment(businessId, order.id, paid)
            }
        }

        /** The four digits the customer said. */
        fun handOver(
            order: BusinessOrderDto,
            code: String,
        ) {
            if (order.id in _ui.value.working) return
            _ui.update { it.copy(working = it.working + order.id, codeProblems = it.codeProblems - order.id) }
            viewModelScope.launch {
                when (val result = orders.handOver(businessId, order.id, code)) {
                    is NetworkResult.Success -> {
                        val now = result.data.order
                        put(now)
                        val unlock = result.data.showStripeUnlockPrompt == true || now.showStripeUnlockPrompt == true
                        val total = now.totalText.takeIf { unlock }
                        _ui.update { it.copy(working = it.working - order.id, unlockTotal = total ?: it.unlockTotal) }
                        _notices.emit(OrdersNotice("${order.orderNumber} is handed over"))
                    }
                    is NetworkResult.Failure -> codeRefused(order, result.error)
                }
            }
        }

        private suspend fun codeRefused(
            order: BusinessOrderDto,
            error: NetworkError,
        ) {
            val problem = error.commerceProblem(ACTION_FAILED)
            // Closed for a while after too many, handed over by a colleague, or only the answer was lost: what it is now says it.
            val now = if (problem.code == CommerceCode.WRONG_PICKUP_CODE) null else readAgain(order.id)?.also { put(it) }
            val saysItself = now != null && (now.status != OrderStatus.READY || now.pickupCodeLockedUntil != null)
            val refused = (error.code ?: 0) in REFUSALS
            // "Nothing was handed over" only where that is known: the server said no, or the order still stands here.
            val words =
                when {
                    refused -> "${problem.message} $NOT_HANDED_OVER"
                    now != null -> "$ACTION_FAILED $NOT_HANDED_OVER"
                    else -> HAND_OVER_UNSURE
                }
            _ui.update {
                it.copy(
                    working = it.working - order.id,
                    codeProblems = if (saysItself) it.codeProblems else it.codeProblems + (order.id to words),
                )
            }
            // By this very tap when only its answer was lost, or by a colleague: either way they have it.
            if (now?.status == OrderStatus.COMPLETED) _notices.emit(OrdersNotice("${order.orderNumber} is handed over"))
        }

        fun decline(
            orderId: String,
            reason: String,
            note: String,
            soldOutItemIds: List<String> = emptyList(),
        ) {
            val order = _ui.value.order(orderId) ?: return
            val words = if (order.status == OrderStatus.PLACED) "Declined ${order.orderNumber}" else "Cancelled ${order.orderNumber}"
            act(orderId, words, closesSheet = true) {
                orders.decline(businessId, orderId, reason, note.trim().ifEmpty { null }, soldOutItemIds)
            }
        }

        /**
         * [amountCents] null gives back all that is left. One whose answer never came is sent again as it was, whatever is asked
         * for now: the money goes back once.
         */
        fun refund(
            orderId: String,
            amountCents: Int?,
            askId: String? = null,
            giveRewardBack: Boolean? = null,
        ) {
            if (orderId in _ui.value.working) return
            val before = sentRefunds.of(orderId)
            // As it was when the sheet opened, never the newest: a live message may have moved it unseen.
            val seen = _ui.value.refundSeen
            val sent = before ?: SentRefund(UUID.randomUUID().toString(), amountCents, askId, seen, giveRewardBack)
            sentRefunds.keep(orderId, sent)
            _ui.update { it.copy(working = it.working + orderId, sheetError = null) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: what the server says of it is still heard.
                withContext(NonCancellable) {
                    val request =
                        RefundOrderRequest(
                            amountCents = sent.amountCents,
                            clientRequestId = sent.id,
                            askId = sent.askId,
                            expectedRefundedCents = sent.expectedCents,
                            giveRewardBack = sent.giveRewardBack,
                        )
                    val answer = orders.refund(businessId, orderId, request)
                    val error = answer.error
                    if (error == null) sentRefunds.forget(orderId)
                    answer.order?.let(::put)
                    if (error == null) {
                        _ui.update { it.copy(working = it.working - orderId, sheet = null, refund = null) }
                        // Asked for, it is "refunded" once the payment is confirmed; the ticket says how far it is.
                        _notices.emit(OrdersNotice(if (answer.order?.refundAsk == null) "Refunded" else "Refund sent"))
                    } else {
                        notRefunded(orderId, sent, error, again = before != null)
                    }
                }
            }
        }

        private suspend fun notRefunded(
            orderId: String,
            sent: SentRefund,
            error: NetworkError,
            again: Boolean,
        ) {
            val problem = error.commerceProblem(ACTION_FAILED)
            val code = error.code ?: 0
            // Being signed out or too fast says nothing about one that may have gone through already.
            val noAnswer = code !in REFUSALS || code == TIMED_OUT || problem.code == CommerceCode.REFUND_UNSURE
            val silent = noAnswer || again && code in NOT_ABOUT_IT
            if (!silent) sentRefunds.forget(orderId)
            val step =
                when {
                    silent -> RefundStep.Unsure(sent, again)
                    code != CONFLICT -> null
                    else ->
                        problem.confirm
                            ?.takeIf { problem.code == CommerceCode.ASK_GONE }
                            ?.let { RefundStep.Gone(it, sent.amountCents, sent.giveRewardBack) }
                            // It isn't as they saw it any more: the same button would only be refused again.
                            ?: RefundStep.Moved(
                                words = problem.refundedSince?.trimEnd('.') ?: problem.message,
                                waits = problem.code.equals(CommerceCode.REFUND_UNDER_WAY, ignoreCase = true),
                            )
                }
            _ui.update {
                it.copy(working = it.working - orderId, refund = step, sheetError = problem.message.takeIf { step == null })
            }
            if (silent || code == CONFLICT) readAgain(orderId)?.let(::put)
        }

        /** "We can't refund this": a word to the customer, never money. The same no a second time is one no. */
        fun sayNo(
            orderId: String,
            note: String,
        ) {
            if (orderId in _ui.value.working) return
            val name = _ui.value.order(orderId)?.customer?.firstName?.takeIf { it.isNotBlank() } ?: "Your customer"
            _ui.update { it.copy(working = it.working + orderId, sheetError = null) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile.
                val answer = withContext(NonCancellable) { orders.declineRefundAsk(businessId, orderId, note.trim().ifEmpty { null }) }
                val error = answer.error
                val conflict = error?.code == CONFLICT
                val unheard = error != null && (error.code ?: 0) !in REFUSALS
                // Someone on the team was faster, or it ended meanwhile: the order as it is now.
                val now = answer.order ?: if (conflict || unheard) readAgain(orderId) else null
                now?.let(::put)
                // An answer that was lost may have gone through all the same: then there is nothing left to say no to.
                val wentThrough = unheard && now?.refundAsk?.state == SAID_NO
                val closes = error == null || conflict || wentThrough
                val words = error?.takeUnless { wentThrough }?.let { if (unheard) UNSURE else it.message }
                _ui.update {
                    it.copy(
                        working = it.working - orderId,
                        sheet = if (closes) null else it.sheet,
                        sheetError = words.takeUnless { closes },
                    )
                }
                if (closes) _notices.emit(OrdersNotice(words ?: "$name was told that you can't.", bad = words != null))
            }
        }

        private suspend fun readAgain(orderId: String): BusinessOrderDto? =
            (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.data?.order

        private fun act(
            orderId: String,
            done: String?,
            closesSheet: Boolean = false,
            call: suspend () -> NetworkResult<BusinessOrderResponse>,
        ) {
            if (orderId in _ui.value.working) return
            _ui.update { it.copy(working = it.working + orderId, sheetError = null) }
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        val order = result.data.order
                        put(order)
                        val unlock = result.data.showStripeUnlockPrompt == true || order.showStripeUnlockPrompt == true
                        _ui.update {
                            it.copy(
                                working = it.working - orderId,
                                sheet = if (closesSheet) null else it.sheet,
                                unlockTotal = if (unlock) order.totalText ?: it.unlockTotal else it.unlockTotal,
                            )
                        }
                        done?.let { _notices.emit(OrdersNotice(it)) }
                    }
                    is NetworkResult.Failure -> refused(orderId, result.error, inSheet = closesSheet)
                }
            }
        }

        private suspend fun refused(
            orderId: String,
            error: NetworkError,
            inSheet: Boolean,
        ) {
            val problem = error.commerceProblem(ACTION_FAILED)
            if (problem.code == CommerceCode.ALREADY_CLOSED) {
                // Someone else, or the customer, got there first: show where it stands now, without a fuss.
                (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.let { put(it.data.order) } ?: read()
                _ui.update { it.copy(working = it.working - orderId, sheet = if (inSheet) null else it.sheet) }
                return
            }
            _ui.update { it.copy(working = it.working - orderId, sheetError = problem.message.takeIf { inSheet }) }
            if (!inSheet) _notices.emit(OrdersNotice(problem.message, bad = true))
        }

        fun dismissUnlock() = _ui.update { it.copy(unlockTotal = null) }

        // ---- pausing, and the store's settings ----

        /** "Start again", after something was refunded meanwhile: the form with what is so now, and nothing chosen. */
        fun refundAnew(order: BusinessOrderDto) {
            val askId = (_ui.value.sheet as? OrdersSheet.Refund)?.askId
            // A live message's copy leaves the request out: only one that says it is over takes it away.
            open(OrdersSheet.Refund(order.id, askId.takeIf { (order.refundAsk?.state ?: ASKED) == ASKED }))
        }

        fun open(sheet: OrdersSheet?) {
            val unsure = (sheet as? OrdersSheet.Refund)?.let { sentRefunds.of(it.orderId) }?.let { RefundStep.Unsure(it) }
            val seen = (sheet as? OrdersSheet.Refund)?.let { _ui.value.order(it.orderId)?.refundedCents } ?: 0
            _ui.update { it.copy(sheet = sheet, sheetError = null, refund = unsure, refundSeen = seen) }
            if (sheet == OrdersSheet.Stock) {
                readStock()
                askEditsItems()
            }
            if (sheet == OrdersSheet.Orderable) {
                // Nothing starts ticked, also when the list was closed with something ticked.
                _ui.update { it.copy(orderable = OrdersOrderableUi()) }
                readOrderable()
            }
        }

        /** [minutes]: 30, 60 or `rest_of_day`; 0 takes orders again. */
        fun pauseOrders(minutes: Any) =
            saveSettings(mapOf("pause_minutes" to minutes)) { saved ->
                if (saved.paused == true || saved.pauseOrdersUntil != null && minutes != 0) {
                    val back = clockWords(saved.pauseOrdersUntil)
                    if (back != null) "Orders are paused until $back" else "Orders are paused"
                } else {
                    "Taking orders again"
                }
            }

        fun saveSettings(
            changes: Map<String, Any?>,
            words: (CommerceSettingsDto) -> String = { "Saved" },
        ) {
            if (_ui.value.savingSettings || changes.isEmpty()) return
            _ui.update { it.copy(savingSettings = true, sheetError = null) }
            viewModelScope.launch {
                when (val result = orders.updateSettings(businessId, changes)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(settings = result.data, savingSettings = false, sheet = null) }
                        _notices.emit(OrdersNotice(words(result.data)))
                    }
                    is NetworkResult.Failure -> {
                        val problem = result.error.commerceProblem(ACTION_FAILED)
                        _ui.update { it.copy(savingSettings = false, sheetError = problem.message.takeIf { _ -> it.sheet != null }) }
                        if (_ui.value.sheet == null) _notices.emit(OrdersNotice(problem.message, bad = true))
                    }
                }
            }
        }

        // ---- sold out, and back in stock ----

        private fun readStock() {
            _ui.update { it.copy(stock = it.stock.copy(error = null)) }
            viewModelScope.launch {
                when (val result = catalog.items(businessId)) {
                    is NetworkResult.Success ->
                        _ui.update { ui ->
                            ui.copy(
                                stock =
                                    ui.stock.copy(
                                        rows =
                                            result.data.items
                                                .filter { it.isOrderable == true && it.status != "archived" && it.status != "draft" }
                                                .map(::stockRow),
                                    ),
                            )
                        }
                    is NetworkResult.Failure ->
                        _ui.update { ui ->
                            ui.copy(stock = ui.stock.copy(error = result.error.commerceProblem("Couldn't read your items.").message))
                        }
                }
            }
        }

        fun retryStock() = readStock()

        /** With [option], only that size or extra. */
        fun setInStock(
            itemId: String,
            inStock: Boolean,
            option: ItemOptionRef? = null,
        ) {
            switchStock(itemId) { orders.setInStock(businessId, itemId, inStock, option) }
        }

        /** How many of a size that ran out there are now, and for sale again; [seen]: how many it showed. */
        fun countSize(
            itemId: String,
            option: ItemOptionRef,
            count: Int,
            seen: Int,
        ) {
            // Refused, it moved meanwhile: the list is read again.
            switchStock(itemId, onRefused = ::readStock) { orders.setInStock(businessId, itemId, true, option, count, seen) }
        }

        /** The counts by size, asked in place of the item's switch. [onDone] gets the server's words where it refused, else null. */
        fun restock(
            itemId: String,
            groupId: String,
            counts: List<CatalogSizeCountRequest>,
            onDone: (String?) -> Unit,
        ) {
            viewModelScope.launch {
                val result = catalog.setSizeCounts(businessId, itemId, CatalogSizeCountsRequest(groupId, counts))
                readStock()
                onDone((result as? NetworkResult.Failure)?.error?.commerceProblem(ACTION_FAILED)?.message)
            }
        }

        private fun switchStock(
            itemId: String,
            onRefused: () -> Unit = {},
            call: suspend () -> NetworkResult<ItemStockDto>,
        ) {
            if (itemId in _ui.value.stock.working) return
            _ui.update { it.copy(stock = it.stock.copy(working = it.stock.working + itemId)) }
            viewModelScope.launch {
                val result = call()
                _ui.update { ui ->
                    val stock = ui.stock.copy(working = ui.stock.working - itemId)
                    if (result !is NetworkResult.Success) return@update ui.copy(stock = stock)
                    val now = result.data
                    ui.copy(
                        stock =
                            stock.copy(
                                rows =
                                    stock.rows?.map { row ->
                                        if (row.id != itemId) {
                                            row
                                        } else {
                                            row.copy(
                                                inStock = now.inStock ?: row.inStock,
                                                groups = now.modifiers ?: row.groups,
                                                left = now.stockQuantity.takeIf { now.trackInventory == true },
                                                counts = now.optionCounts,
                                            )
                                        }
                                    },
                            ),
                    )
                }
                if (result is NetworkResult.Failure) {
                    _notices.emit(OrdersNotice(result.error.commerceProblem(ACTION_FAILED).message, bad = true))
                    onRefused()
                }
            }
        }

        // ---- what people can order ----

        private var itemsRightAsked = false

        /** Asked once a visit, and only when there is something to choose. No answer leaves what was known. */
        private fun askItemsRight() {
            val settings = _ui.value.settings ?: return
            if (itemsRightAsked || (settings.itemsToTurnOn ?: 0) + (settings.itemsNeedingChoices ?: 0) == 0) return
            itemsRightAsked = true
            viewModelScope.launch {
                val access = (team.access(businessId) as? NetworkResult.Success)?.data
                if (access != null) _ui.update { it.copy(editsItems = access.allows(BusinessPermission.CATALOG_EDIT)) }
            }
        }

        /** Who may change items gives a count for every size at once; who may only switch stock, one by one. */
        private fun askEditsItems() {
            if (_ui.value.editsItems != null) return
            viewModelScope.launch {
                val access = (team.access(businessId) as? NetworkResult.Success)?.data
                if (access != null) _ui.update { it.copy(editsItems = access.allows(BusinessPermission.CATALOG_EDIT)) }
            }
        }

        fun readOrderable() {
            _ui.update { it.copy(orderable = it.orderable.copy(error = null)) }
            viewModelScope.launch {
                when (val result = catalog.items(businessId)) {
                    is NetworkResult.Success ->
                        _ui.update { ui ->
                            val (incomplete, ready) = result.data.items.filter { it.isOneAndOff }.partition { it.needsChoices }
                            val rows = ready.map(::stockRow)
                            val still = ui.orderable.ticked.intersect(rows.map { it.id }.toSet())
                            val read = ui.orderable.copy(rows = rows, incomplete = incomplete.map(::stockRow), ticked = still)
                            ui.copy(orderable = read)
                        }
                    is NetworkResult.Failure -> {
                        val words = result.error.commerceProblem("Couldn't read your items.").message
                        _ui.update { it.copy(orderable = it.orderable.copy(error = words)) }
                    }
                }
            }
        }

        fun tickOrderable(itemId: String) =
            _ui.update { ui ->
                val ticked = ui.orderable.ticked
                ui.copy(orderable = ui.orderable.copy(ticked = if (itemId in ticked) ticked - itemId else ticked + itemId))
            }

        fun tickEveryOrderable() =
            _ui.update { ui ->
                val all = ui.orderable.rows.orEmpty().map { it.id }.toSet()
                ui.copy(orderable = ui.orderable.copy(ticked = if (ui.orderable.everyTicked) emptySet() else all))
            }

        /** Lets people order what is ticked. */
        fun saveOrderable() {
            val now = _ui.value.orderable
            val chosen = now.rows.orEmpty().map { it.id }.filter { it in now.ticked }
            if (now.saving || chosen.isEmpty()) return
            _ui.update { it.copy(orderable = it.orderable.copy(saving = true), sheetError = null) }
            viewModelScope.launch {
                var updated = 0
                for (part in chosen.chunked(MOST_AT_ONCE)) {
                    when (val result = orders.makeOrderable(businessId, part)) {
                        is NetworkResult.Success -> {
                            updated += result.data.updated
                            _ui.update { it.copy(settings = result.data.commerceSettings) }
                        }
                        is NetworkResult.Failure -> {
                            val words = result.error.commerceProblem(ACTION_FAILED).message
                            _ui.update { it.copy(orderable = it.orderable.copy(saving = false), sheetError = words) }
                            readOrderable()
                            return@launch
                        }
                    }
                }
                _ui.update { it.copy(orderable = OrdersOrderableUi(), sheet = null) }
                _notices.emit(OrdersNotice("People can order ${if (updated == 1) "1 item" else "$updated items"} now."))
            }
        }

        /** On the page, one price, and not switched on: the server's own rule (`businessCommerce/orderableItems.js`). */
        private val BusinessCatalogManagedItemDto.isOneAndOff: Boolean
            get() =
                status == "active" && isOrderable != true && (kind == "product" || kind == "menu_item") &&
                    (priceCents ?: 0) >= LEAST_PRICE_CENTS && (priceMaxCents ?: 0) == 0

        private val BusinessCatalogManagedItemDto.needsChoices: Boolean
            get() = details?.choicesLeftOut == true && modifiers.isNullOrEmpty()

        private fun stockRow(dto: BusinessCatalogManagedItemDto) =
            StockRow(
                id = dto.id,
                name = dto.name,
                priceCents = dto.priceCents,
                kind = dto.kind,
                inStock = dto.inStock != false,
                provider = dto.externalProvider,
                left = dto.stockQuantity.takeIf { dto.trackInventory == true },
                groups = dto.modifiers.orEmpty(),
                counts = dto.optionCounts,
            )

        private fun countsOf(rows: List<BusinessOrderDto>) =
            BusinessOrderCountsDto(
                placed = rows.count { OrdersQueueTab.of(it.status) == OrdersQueueTab.New },
                inProgress = rows.count { OrdersQueueTab.of(it.status) == OrdersQueueTab.InProgress },
                ready = rows.count { OrdersQueueTab.of(it.status) == OrdersQueueTab.Ready },
            )

        private fun clockAhead(serverTime: String?): Long? =
            commerceInstant(serverTime)?.let { it.toEpochMilli() - System.currentTimeMillis() }

        private companion object {
            /** With the room joined, a slow read only catches what a lost event would miss. */
            const val SLOW_READ_MS = 60_000L
            const val FAST_READ_MS = 12_000L
            const val MAX_PAGES = 4
            const val READ_FAILED = "Couldn't read your orders. Check your connection and try again."
            const val UNSURE = "We couldn't tell if that went through. Try again."
            const val CONFLICT = 409
            const val TIMED_OUT = 408
            const val SAID_NO = "said_no"
            const val ASKED = "asked"

            /** A return the shop has something to do about. */
            val RETURN_WAITS = setOf(ReturnState.ASKED, ReturnState.SENT)
            val NOT_ABOUT_IT = setOf(401, 403, 429)
            val REFUSALS = 400..499
            const val ACTION_FAILED = "That didn't go through. Try again."
            const val NOT_HANDED_OVER = "Nothing was handed over."
            const val HAND_OVER_UNSURE = "We couldn't tell whether that went through. Check the order before you hand it over."

            /** Items one change may name (the server's limit). */
            const val MOST_AT_ONCE = 500
            const val LEAST_PRICE_CENTS = 50
            const val NOT_HERE = "Pickup orders aren't available for this business yet."
        }
    }

/** A line at the bottom of the queue; [newOrder] also rings for the counter. */
data class OrdersNotice(
    val text: String,
    val bad: Boolean = false,
    val newOrder: Boolean = false,
)
