package app.pantopus.android.ui.screens.orders

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchQuoteDto
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.transactions.TransactionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.isAnswer
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.transactions.TransactionsRepository
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import javax.inject.Inject

/**
 * What is open between the person and businesses right now (nav simplification, spec 2.2 and 2.4), composed on the
 * phone from lists it already reads: pickup orders on their way (`GET /api/orders/mine?status=active`), coming
 * bookings and what waits for the person (`GET /api/me/transactions`), and their "What do you need?" requests. Every
 * read is optional: one the server refuses, or a server without it, counts as none, so whatever it feeds simply doesn't
 * show; one that fails keeps what it last said.
 */
data class ActivitySummary(
    /** Pickup orders on their way (placed, accepted, ready). */
    val pickups: List<BuyerOrderDto> = emptyList(),
    /** Bookings still to come, soonest first (only while booking is in this build). */
    val upcomingBookings: List<TransactionDto> = emptyList(),
    /** What waits for the person in the orders list, its first page: bills to pay, quotes and new times to answer. */
    val waiting: List<TransactionDto> = emptyList(),
    /** How many wait there in all (the server's "To do" count). */
    val toDo: Int = 0,
    /** The person's open "What do you need?" requests, waiting for them or not. */
    val requests: List<DispatchDto> = emptyList(),
    /** The person has ordered for pickup before (the hub opens on Orders when nothing is open). */
    val hasPastOrders: Boolean = false,
    /** Every list has answered: an empty one is then really empty. */
    val isKnown: Boolean = false,
) {
    /** Quotes waiting for the person's answer, but for a request's own: those are compared on the request. */
    val quotes: List<TransactionDto>
        get() {
            val onRequests = requests.ownQuotes()
            return waiting.filter { it.kind == "quote" && it.id !in onRequests }
        }

    /** Bookings the business asked to move, waiting for the person's answer. */
    val newTimes: List<TransactionDto>
        get() = waiting.filter { LaunchFeatures.publicScheduling && it.action?.key == "answer_new_time" }

    /** Quotes waiting: each one sent straight to the person, and each request with quotes to compare. */
    val quotesWaiting: Int get() = quotes.size + requests.count { it.quotesToCompare.isNotEmpty() }

    /** Requests that wait for the person for another reason: a payment, new terms, a job marked done. */
    val requestsToAnswer: Int get() = requests.count { it.waitsForAnswer }

    /** The pickup orders ready to collect. One the shop brings or ships is packed, not waiting for them. */
    val readyPickups: List<BuyerOrderDto> get() = pickups.filter { it.status == OrderStatus.READY && !it.isSent }

    /** Everything open: the hub's Active segment is chosen first while this is above zero. */
    val activeTotal: Int get() = pickups.size + upcomingBookings.size + toDo + requests.size

    /** The bookings still to come that don't wait for the person: the ones that do are among [waiting]. */
    val comingUp: List<TransactionDto> get() = upcomingBookings.filter { it.action == null }

    /** The bookings the business said yes to: one only asked for, still to pay or with a new time is no appointment yet. */
    val appointments: List<TransactionDto> get() = upcomingBookings.filter { it.status == "confirmed" }

    /** The [appointments] on [day] in [zone]. */
    fun bookingsOn(
        day: java.time.LocalDate,
        zone: java.time.ZoneId = java.time.ZoneId.systemDefault(),
    ): List<TransactionDto> =
        appointments.filter { booking ->
            val start = booking.startsAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() } ?: return@filter false
            start.atZone(zone).toLocalDate() == day
        }
}

/** Reads [ActivitySummary]. */
class ActivitySummaryReader
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val transactions: TransactionsRepository,
        private val dispatch: DispatchRepository,
        private val guidance: GuidanceRepository,
    ) {
        /**
         * Reads every list again; one that fails keeps what [before] had. [past]: also ask whether the person has ordered
         * before (the hub's first segment); the side menu doesn't.
         */
        suspend fun read(
            before: ActivitySummary?,
            past: Boolean = false,
        ): ActivitySummary =
            coroutineScope {
                val kept = before ?: ActivitySummary()
                val active = async { orders.mine("active") }
                val pastOrders = async { if (past) orders.mine("past") else null }
                val upcoming = async { if (LaunchFeatures.publicScheduling) transactions.page("upcoming", kind = "booking") else null }
                val toDo = async { transactions.page("action_needed") }
                // Only while "What do you need?" is on for the person, as the hub lists them.
                val requests = async { if (guidance.state.value?.dispatch == true) dispatch.mine("active") else null }
                ActivitySummary(
                    pickups = active.await().orKept(kept.pickups) { it?.orders.orEmpty() },
                    upcomingBookings = upcoming.await().orKept(kept.upcomingBookings) { it?.items.orEmpty() },
                    waiting = toDo.await().orKept(kept.waiting) { it?.items.orEmpty() },
                    toDo = toDo.await().orKept(kept.toDo) { it?.actionNeededCount ?: it?.items.orEmpty().size },
                    requests = requests.await().orKept(kept.requests) { it?.dispatches.orEmpty() },
                    hasPastOrders = pastOrders.await().orKept(kept.hasPastOrders) { it?.orders.orEmpty().isNotEmpty() },
                    isKnown =
                        listOfNotNull(active.await(), upcoming.await(), toDo.await(), requests.await()).all { it.isAnswer },
                )
            }
    }

/** [from] what was read, or from null when it wasn't asked for or the server refused; [kept] when it couldn't be read. */
private fun <T : Any, R> NetworkResult<T>?.orKept(
    kept: R,
    from: (T?) -> R,
): R = if (this == null || isAnswer) from((this as? NetworkResult.Success)?.data) else kept

// What a "What do you need?" request waits for, by the server's own rule for Needs you (`needsYouDispatch.js`). The
// status says "done": `actions.confirm` is already true for a job that is only scheduled.

/** The person has something to answer on this request beside quotes: a payment, new terms, or the job marked done. */
private val DispatchDto.waitsForAnswer: Boolean
    get() = pendingApproval != null || actions?.pay == true || status == "changed" || status == "reported_done"

/** The quotes to compare on this request; none once one is picked. */
private val DispatchDto.quotesToCompare: List<DispatchQuoteDto>
    get() = if (waitsForAnswer) emptyList() else quotes.orEmpty().filter { it.state == "quoted" }

/** These requests' own quotes: they are compared there, so nothing lists or counts them a second time. */
internal fun List<DispatchDto>.ownQuotes(): Set<String> = flatMap { it.quotes.orEmpty() }.mapNotNull { it.quoteId }.toSet()
