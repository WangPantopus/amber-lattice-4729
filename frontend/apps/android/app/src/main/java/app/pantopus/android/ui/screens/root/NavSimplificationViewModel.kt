package app.pantopus.android.ui.screens.root

import android.content.Context
import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.isAnswer
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.BusinessWaiting
import app.pantopus.android.data.businesses.BusinessWaitingRepository
import app.pantopus.android.data.money.MoneyRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import app.pantopus.android.data.support_trains.SupportTrainsRepository
import app.pantopus.android.ui.screens.orders.ActivitySummary
import app.pantopus.android.ui.screens.orders.ActivitySummaryReader
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/**
 * The nav simplification's live counts (spec 2.1 and 2.2), read when the app comes back, when the side menu opens and
 * when Today or a business's Home comes back: what is open with businesses ([ActivitySummary]) and the bills to pay for
 * "Active now" and Needs you, and each of the person's businesses' new orders for "Open <Business> · N new" and the
 * owner's Needs you row. Every read is optional: a refusal or an older server reads as nothing, and nothing is drawn for
 * it. A change of account starts empty.
 */
@HiltViewModel
class NavSimplificationViewModel
    @Inject
    constructor(
        private val reader: ActivitySummaryReader,
        private val orders: StorefrontOrdersRepository,
        private val rewards: RewardsRepository,
        private val supportTrains: SupportTrainsRepository,
        private val invoices: BusinessInvoicesRepository,
        private val money: MoneyRepository,
        private val businessWaiting: BusinessWaitingRepository,
        auth: AuthRepository,
        @ApplicationContext context: Context,
    ) : ViewModel() {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val _summary = MutableStateFlow<ActivitySummary?>(null)
        val summary: StateFlow<ActivitySummary?> = _summary.asStateFlow()

        /** New orders waiting, by business id (only businesses whose queue the person may read). */
        val pending: StateFlow<Map<String, Int>> = orders.newOrders

        /** Booking requests and quotes asked, by business id: Business Mode's Home and its Orders tab show them. */
        val waiting: StateFlow<Map<String, BusinessWaiting>> = businessWaiting.waiting

        private val _knownFor = MutableStateFlow<List<String>?>(null)

        /** The businesses for which everything here has answered, once at least: nothing to show is then really nothing. */
        val knownFor: StateFlow<List<String>?> = _knownFor.asStateFlow()

        private val _owed = MutableStateFlow<List<BusinessInvoiceDto>>(emptyList())

        /** The bills and requests the person has to pay, as the To pay list reads them (overdue ones among them). */
        val owed: StateFlow<List<BusinessInvoiceDto>> = _owed.asStateFlow()

        private val _readyRewards = MutableStateFlow(0)

        /** Punch-card rewards ready to use, beside "Orders, bookings & rewards" (from a server with punch cards). */
        val readyRewards: StateFlow<Int> = _readyRewards.asStateFlow()

        private val _supportTrainActive = MutableStateFlow(false)

        /** The person organizes or helps a Support Train that is going (published or active). */
        val supportTrainActive: StateFlow<Boolean> = _supportTrainActive.asStateFlow()

        private val _lastBusiness = MutableStateFlow<String?>(null)

        /** The business the person last opened from the menu, on this phone ("Open <Business>" with two or more). */
        val lastBusiness: StateFlow<String?> = _lastBusiness.asStateFlow()

        private var account: String? = null
        private var job: Job? = null
        private var readFor: List<String>? = null
        private var readAt = 0L

        init {
            viewModelScope.launch {
                auth.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .collect { userId ->
                        account = userId
                        job?.cancel()
                        _summary.value = null
                        _knownFor.value = null
                        _owed.value = emptyList()
                        readAt = 0L
                        orders.clearNewOrders()
                        businessWaiting.clear()
                        _readyRewards.value = 0
                        _supportTrainActive.value = false
                        _lastBusiness.value = userId?.let { prefs.getString(lastKey(it), null) }
                    }
            }
            // A bill was paid or declined, or a new one came: what each is for is read again with the number.
            viewModelScope.launch { money.toPayCount.drop(1).collect { if (account != null) readOwed() } }
        }

        /** Today, or a business's Home, came back: read again unless that was only just done. */
        fun returned(businessIds: List<String>) {
            if (SystemClock.elapsedRealtime() - readAt >= RETURN_MS) refresh(businessIds)
        }

        /** Reads again; [businessIds] are the person's businesses (the menu's switcher list). */
        fun refresh(businessIds: List<String>) {
            if (account == null) return
            // A read already running for the same businesses is enough; a new list (just loaded) starts again.
            if (job?.isActive == true) {
                if (readFor == businessIds) return
                job?.cancel()
            }
            readFor = businessIds
            readAt = SystemClock.elapsedRealtime()
            job =
                viewModelScope.launch {
                    coroutineScope {
                        val summary = async { reader.read(before = _summary.value) }
                        val train =
                            async {
                                supportTrains.mineStored().data?.supportTrains.orEmpty().any { train ->
                                    train.status == "published" || train.status == "active"
                                }
                            }
                        val ready =
                            async {
                                when (val cards = rewards.myCards()) {
                                    is Offered.Yes -> cards.value.sumOf { it.rewardsAvailable }
                                    else -> 0
                                }
                            }
                        val queues = businessIds.take(MAX_BUSINESSES).map { id -> async { readNewOrders(id) } }
                        val owed = async { readOwed() }
                        _summary.value = summary.await()
                        _readyRewards.value = ready.await()
                        _supportTrainActive.value = train.await()
                        val answered = queues.awaitAll() + owed.await() + summary.await().isKnown
                        if (answered.all { it }) _knownFor.value = businessIds
                    }
                }
        }

        /**
         * The queue's own read keeps the number; a person who may not see that queue has none, a failed read keeps it.
         * Whether the server answered.
         */
        private suspend fun readNewOrders(businessId: String): Boolean {
            val read = orders.queue(businessId, "placed")
            val refused = (read as? NetworkResult.Failure)?.error
            if (refused is NetworkError.Forbidden || refused == NetworkError.NotFound) orders.noteNewOrders(businessId, 0)
            return read.isAnswer
        }

        /** Pay & Wallet is on screen: its To pay card shows the bills themselves, read again on every arrival. */
        fun readBills() {
            if (account != null) viewModelScope.launch { readOwed() }
        }

        /** Whether the server answered; a failed read keeps the last bills. */
        private suspend fun readOwed(): Boolean {
            val read = invoices.receivedInvoices(page = 1, pageSize = OWED_PAGE, state = "owed")
            // A person's own "Pay" was paid at once: never something to pay (as the To pay list reads it).
            val bills = (read as? NetworkResult.Success)?.data?.invoices
            if (bills != null) _owed.value = bills.filterNot { it.kind == "payment" || it.wayIn == "person_pay" }
            return read.isAnswer
        }

        /** Business Mode's Home or Orders tab is on screen: what else waits there, for the lists the person may open. */
        fun readWaiting(
            businessId: String,
            bookings: Boolean,
            quotes: Boolean,
        ) {
            if (account == null || businessId.isBlank()) return
            viewModelScope.launch { businessWaiting.read(businessId, bookings, quotes) }
        }

        /** Remembers [businessId] as the one last opened from the menu. */
        fun opened(businessId: String) {
            val who = account ?: return
            _lastBusiness.value = businessId
            prefs.edit().putString(lastKey(who), businessId).apply()
        }

        private fun lastKey(who: String) = "lastBusiness.$who"

        private companion object {
            const val PREFS = "nav_simplification"

            /** Owners of more businesses than this see the first ones' counts only (one read each). */
            const val MAX_BUSINESSES = 5

            const val OWED_PAGE = 50

            /** Coming back to Today or Home sooner than this after a read doesn't read again. */
            const val RETURN_MS = 5_000L
        }
    }

/** One part of "Active now": how many, and its words for one and for more. */
private class ActivePart(
    val count: Int,
    val one: String,
    val many: String,
)

/**
 * "1 pickup order ready · 1 bill to pay · 1 booking today": "Active now"'s words (spec 2.2) with the sum of its parts;
 * null when nothing is open. One wording and one order on iOS, web and Android, and each thing counts once.
 */
fun activeNowWords(
    summary: ActivitySummary?,
    toPay: Int,
    today: LocalDate = LocalDate.now(),
): Pair<String, Int>? {
    val s = summary ?: ActivitySummary()
    val ready = s.readyPickups.size
    val parts =
        listOf(
            ActivePart(ready, "pickup order ready", "pickup orders ready"),
            ActivePart(s.pickups.size - ready, "order in progress", "orders in progress"),
            ActivePart(toPay, "bill to pay", "bills to pay"),
            ActivePart(s.bookingsOn(today).size, "booking today", "bookings today"),
            ActivePart(s.newTimes.size, "new booking time to answer", "new booking times to answer"),
            ActivePart(s.quotesWaiting, "quote waiting", "quotes waiting"),
            ActivePart(s.requestsToAnswer, "request to answer", "requests to answer"),
        ).filter { it.count > 0 }
    if (parts.isEmpty()) return null
    return parts.joinToString(" · ") { "${it.count} ${if (it.count == 1) it.one else it.many}" } to parts.sumOf { it.count }
}
