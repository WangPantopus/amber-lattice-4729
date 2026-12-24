@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.api.models.orders.BusinessOrderCountsDto
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.RefundOrderRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.realtime.SocketManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/** Nav args of the orders screen: the business, and the order a notice or link opened it for. */
const val BUSINESS_ORDERS_ID_KEY = "businessId"
const val BUSINESS_ORDERS_ORDER_KEY = "orderId"

/** Where an order stands at the counter. */
enum class OrdersQueueTab(
    val label: String,
    val key: String,
) {
    New("New", "new"),

    /** Orders for later still to come, the soonest first; a new one waits under [New] too until it is answered. */
    Scheduled("Scheduled", "scheduled"),
    InProgress("In progress", "in_progress"),
    Ready("Ready", "ready"),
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
    }
}

/** What the orders screen has open over the queue. */
sealed interface OrdersSheet {
    data object Pause : OrdersSheet

    data object Stock : OrdersSheet

    data object Settings : OrdersSheet

    /** Declining a new order, or cancelling one already accepted. */
    data class Decline(val orderId: String) : OrdersSheet

    data class Refund(val orderId: String) : OrdersSheet

    /** "We can't refund this", to a customer who asked for the money. */
    data class SayNo(val orderId: String) : OrdersSheet
}

data class StockRow(
    val id: String,
    val name: String,
    val priceCents: Int?,
    val kind: String?,
    val inStock: Boolean,
    val provider: String?,
    val left: Int?,
)

data class OrdersStockUi(
    val rows: List<StockRow>? = null,
    val error: String? = null,
    val working: Set<String> = emptySet(),
)

data class BusinessOrdersUi(
    val loading: Boolean = true,
    /** The queue couldn't be read and there is nothing to show instead. */
    val failed: String? = null,
    val refreshing: Boolean = false,
    val tab: OrdersQueueTab = OrdersQueueTab.New,
    val active: List<BusinessOrderDto> = emptyList(),
    val closed: List<BusinessOrderDto> = emptyList(),
    val closedLoaded: Boolean = false,
    val closedMore: Boolean = false,
    val counts: BusinessOrderCountsDto = BusinessOrderCountsDto(),
    val settings: CommerceSettingsDto? = null,
    /** Minutes picked for an order not accepted yet. */
    val prep: Map<String, Int> = emptyMap(),
    val working: Set<String> = emptySet(),
    /** How far the server's clock is ahead of this phone's, for the countdowns. */
    val clockAheadMs: Long = 0,
    /** A pickup order was just paid at the counter and cards aren't on yet: its total. */
    val unlockTotal: String? = null,
    val sheet: OrdersSheet? = null,
    val stock: OrdersStockUi = OrdersStockUi(),
    val savingSettings: Boolean = false,
    val sheetError: String? = null,
    /** The order a notice opened the screen for. */
    val focusId: String? = null,
) {
    /** The tabs there are: Scheduled only from a server that counts orders for later. */
    val tabs: List<OrdersQueueTab> get() = OrdersQueueTab.entries.filter { it != OrdersQueueTab.Scheduled || counts.scheduled != null }

    fun orders(tab: OrdersQueueTab): List<BusinessOrderDto> =
        when (tab) {
            OrdersQueueTab.Completed -> closed
            OrdersQueueTab.Scheduled -> active.filter(::isToCome).sortedBy { commerceInstant(it.scheduledForAt) }
            // Accepted for later with nothing to do yet: it waits under Scheduled, not among what is being made.
            OrdersQueueTab.InProgress -> active.filter { OrdersQueueTab.of(it.status) == tab && it.scheduledHold != true }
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
            OrdersQueueTab.Ready -> counts.ready
            OrdersQueueTab.Scheduled -> counts.scheduled ?: 0
            OrdersQueueTab.Completed -> 0
        }

    fun order(id: String): BusinessOrderDto? = active.firstOrNull { it.id == id } ?: closed.firstOrNull { it.id == id }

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

        /** One refund is one request, however often it is sent. */
        private var refundRequest: Pair<String, String>? = null

        init {
            viewModelScope.launch {
                orders.queueEvents().collect { event -> event.order?.let { arrived(it, event.pendingOrdersCount) } }
            }
        }

        /** The screen is in front: read the queue and stay in the room until it leaves. */
        fun resume() {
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
                            }
                        }
                        page += 1
                    } while (cursor != null && page < MAX_PAGES)
                    // A long queue's last pages may hold orders for later that this read stopped short of.
                    if (cursor != null && (_ui.value.counts.scheduled ?: 0) > 0) {
                        val later = orders.queue(businessId, OrdersQueueTab.Scheduled.key) as? NetworkResult.Success
                        found = found + later?.data?.orders.orEmpty()
                    }
                    _ui.update {
                        it.copy(active = found.distinctBy(BusinessOrderDto::id), loading = false, refreshing = false, failed = null)
                    }
                    openFocused()
                }
        }

        private fun readFailed(error: NetworkError) {
            val problem = error.commerceProblem(READ_FAILED)
            _ui.update {
                // What is on the screen stays: a counter with a queue in front of it doesn't lose it to one bad read.
                val blank = it.active.isEmpty() && it.loading
                it.copy(
                    loading = false,
                    refreshing = false,
                    failed = if (blank) (if (error == NetworkError.NotFound) NOT_HERE else problem.message) else null,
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
                                val rows = if (first) emptyList() else ui.closed
                                ui.copy(
                                    closed = (rows + result.data.orders.orEmpty()).distinctBy(BusinessOrderDto::id),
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
            val order =
                _ui.value.order(id)
                    ?: (orders.businessOrder(businessId, id) as? NetworkResult.Success)?.data?.order?.also(::put)
            if (order == null) {
                _notices.emit(OrdersNotice("That order isn't here any more.", bad = true))
                return
            }
            select(if (order.scheduledHold == true) OrdersQueueTab.Scheduled else OrdersQueueTab.of(order.status))
        }

        /** An order arrived, or moved on, in the room. The room's copy is everyone's: this person's own buttons are read. */
        private fun arrived(
            order: BusinessOrderDto,
            pending: Int?,
        ) {
            val known = _ui.value.order(order.id)
            put(order)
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

        /** Puts the server's newest [order] where it now stands; the tab's badge, the menu and Today follow. */
        private fun put(order: BusinessOrderDto) {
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
                val next = ui.copy(active = active, closed = closed)
                // Only a server that counts orders for later has a tab for them.
                val scheduled = ui.counts.scheduled?.let { next.orders(OrdersQueueTab.Scheduled).size }
                next.copy(counts = countsOf(active).copy(scheduled = scheduled))
            }
            // Before the first read this phone knows only the one order.
            if (!_ui.value.loading) orders.noteNewOrders(businessId, _ui.value.counts.placed)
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
                    OrderStatus.READY -> "${order.orderNumber} is ready. We told the customer."
                    OrderStatus.COMPLETED -> "${order.orderNumber} picked up"
                    OrderStatus.NO_SHOW -> "${order.orderNumber} marked not collected"
                    else -> null
                }
            act(order.id, done) { orders.setStatus(businessId, order.id, status) }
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

        /** [amountCents] null gives back all that is left. */
        fun refund(
            orderId: String,
            amountCents: Int?,
        ) {
            val key = "$orderId|${amountCents ?: "all"}"
            val request = refundRequest?.takeIf { it.first == key } ?: (key to UUID.randomUUID().toString())
            refundRequest = request
            act(orderId, "Refunded", closesSheet = true, onDone = { refundRequest = null }) {
                orders.refund(businessId, orderId, RefundOrderRequest(amountCents = amountCents, clientRequestId = request.second))
            }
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
                val answer = orders.declineRefundAsk(businessId, orderId, note.trim().ifEmpty { null })
                val error = answer.error
                val conflict = error?.code == CONFLICT
                // Someone on the team was faster, or it ended meanwhile: the order as it is now.
                val now = answer.order ?: if (conflict) (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.data?.order else null
                now?.let(::put)
                val closes = error == null || now != null || conflict
                val words = error?.let { if ((it.code ?: 0) in REFUSALS) it.message else UNSURE }
                _ui.update {
                    it.copy(working = it.working - orderId, sheet = if (closes) null else it.sheet, sheetError = words.takeUnless { closes })
                }
                if (closes) _notices.emit(OrdersNotice(words ?: "$name knows you can't.", bad = words != null))
            }
        }

        private fun act(
            orderId: String,
            done: String?,
            closesSheet: Boolean = false,
            onDone: () -> Unit = {},
            call: suspend () -> NetworkResult<BusinessOrderResponse>,
        ) {
            if (orderId in _ui.value.working) return
            _ui.update { it.copy(working = it.working + orderId, sheetError = null) }
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        val order = result.data.order
                        put(order)
                        onDone()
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

        fun open(sheet: OrdersSheet?) {
            _ui.update { it.copy(sheet = sheet, sheetError = null) }
            if (sheet == OrdersSheet.Stock) readStock()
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

        fun setInStock(
            itemId: String,
            inStock: Boolean,
        ) {
            if (itemId in _ui.value.stock.working) return
            _ui.update { it.copy(stock = it.stock.copy(working = it.stock.working + itemId)) }
            viewModelScope.launch {
                val result = orders.setInStock(businessId, itemId, inStock)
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
                                                inStock = now.inStock ?: inStock,
                                                left = now.stockQuantity.takeIf { now.trackInventory == true },
                                            )
                                        }
                                    },
                            ),
                    )
                }
                if (result is NetworkResult.Failure) {
                    _notices.emit(OrdersNotice(result.error.commerceProblem(ACTION_FAILED).message, bad = true))
                }
            }
        }

        private fun stockRow(dto: BusinessCatalogManagedItemDto) =
            StockRow(
                id = dto.id,
                name = dto.name,
                priceCents = dto.priceCents,
                kind = dto.kind,
                inStock = dto.inStock != false,
                provider = dto.externalProvider,
                left = dto.stockQuantity.takeIf { dto.trackInventory == true },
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
            val REFUSALS = 400..499
            const val ACTION_FAILED = "That didn't go through. Try again."
            const val NOT_HERE = "Pickup orders aren't available for this business yet."
        }
    }

/** A line at the bottom of the queue; [newOrder] also rings for the counter. */
data class OrdersNotice(
    val text: String,
    val bad: Boolean = false,
    val newOrder: Boolean = false,
)
