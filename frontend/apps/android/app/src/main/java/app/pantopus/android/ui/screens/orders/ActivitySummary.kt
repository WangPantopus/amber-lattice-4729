package app.pantopus.android.ui.screens.orders

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.transactions.TransactionDto
import app.pantopus.android.data.api.net.NetworkResult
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
 * bookings and what waits for the person (`GET /api/me/transactions`). Every read is optional: one that fails, or a
 * server without it, counts as none, so whatever it feeds simply doesn't show.
 */
data class ActivitySummary(
    /** Pickup orders on their way (placed, accepted, ready). */
    val pickups: List<BuyerOrderDto> = emptyList(),
    /** Bookings still to come, soonest first (only while booking is in this build). */
    val upcomingBookings: List<TransactionDto> = emptyList(),
    /** What waits for the person in the orders list: bills to pay, quotes to answer (the server's "To do" count). */
    val toDo: Int = 0,
    /** Quotes from businesses waiting for the person's answer (on the To do list's first page). */
    val quotes: List<TransactionDto> = emptyList(),
    /** "What do you need?" requests with something to answer: quotes to compare, a helper to confirm, a new time. */
    val requestsWaiting: Int = 0,
    /** The person has ordered for pickup before (the hub opens on Orders when nothing is open). */
    val hasPastOrders: Boolean = false,
) {
    /** Quotes to answer, sent straight to the person or to a request of theirs. */
    val quotesWaiting: Int get() = quotes.size + requestsWaiting

    /** The pickup orders ready to collect. */
    val readyPickups: List<BuyerOrderDto> get() = pickups.filter { it.status == OrderStatus.READY }

    /** Everything open: the hub's Active segment is chosen first while this is above zero. */
    val activeTotal: Int get() = pickups.size + upcomingBookings.size + toDo + requestsWaiting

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
        /** [past]: also ask whether the person has ordered before (the hub's first segment); the side menu doesn't. */
        suspend fun read(past: Boolean = false): ActivitySummary =
            coroutineScope {
                val active = async { (orders.mine("active") as? NetworkResult.Success)?.data?.orders.orEmpty() }
                val pastOrders =
                    async {
                        if (!past) return@async emptyList()
                        (orders.mine("past") as? NetworkResult.Success)?.data?.orders.orEmpty()
                    }
                val upcoming =
                    async {
                        if (!LaunchFeatures.publicScheduling) return@async emptyList()
                        (transactions.page("upcoming", kind = "booking") as? NetworkResult.Success)?.data?.items.orEmpty()
                    }
                val toDo = async { (transactions.page("action_needed") as? NetworkResult.Success)?.data }
                val requests =
                    async {
                        // Only while "What do you need?" is on for the person, as the hub lists them.
                        if (guidance.state.value?.dispatch != true) return@async 0
                        val open = (dispatch.mine("active") as? NetworkResult.Success)?.data?.dispatches.orEmpty()
                        open.count { it.waitsForRequester() }
                    }
                val waiting = toDo.await()
                ActivitySummary(
                    pickups = active.await(),
                    upcomingBookings = upcoming.await(),
                    toDo = waiting?.let { it.actionNeededCount ?: it.items.size } ?: 0,
                    quotes = waiting?.items.orEmpty().filter { it.kind == "quote" },
                    requestsWaiting = requests.await(),
                    hasPastOrders = pastOrders.await().isNotEmpty(),
                )
            }
    }

/** The person who asked has something to answer on this request (iOS's "action needed" requests). */
private fun DispatchDto.waitsForRequester(): Boolean =
    actions?.approve == true || actions?.confirm == true || pendingApproval?.pay != null || status == "changed"
